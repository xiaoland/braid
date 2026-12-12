use super::{ActorPolicy, WebhookHeaders, has_visible_mention, parse_verified};
use crate::store::{EventKind, IngressEvent};
use hmac::{Hmac, KeyInit as _, Mac as _};
use serde_json::{Value, json};
use sha2::Sha256;

fn payload() -> Value {
    json!({
        "action":"created", "repository":{"node_id":"R1","full_name":"owner/repository"},
        "sender":{"node_id":"HUMAN","login":"human"},
        "issue":{"node_id":"I1","number":1,"state":"open","body":"Current design"},
        "comment":{"id":7,"node_id":"C1","body":"@braid please review", "updated_at":"2026-01-01T00:00:00Z"}
    })
}

fn parse(payload: &Value, event: &str) -> IngressEvent {
    // Signing only prepares valid input for classification tests. The handler
    // tests independently verify fixed signed bytes and authentication failure.
    let body = serde_json::to_vec(payload).unwrap();
    let secret = b"classification-fixture";
    let mut mac = Hmac::<Sha256>::new_from_slice(secret).unwrap();
    mac.update(&body);
    let signature = format!("sha256={}", hex::encode(mac.finalize().into_bytes()));
    parse_verified(
        WebhookHeaders {
            signature: Some(&signature),
            delivery: Some("classification"),
            event: Some(event),
        },
        &body,
        secret,
        &["owner/repository".into()],
        "braid",
        ActorPolicy {
            app_node_id: "APP",
            app_login: "braid[bot]",
            agent_node_ids: &["AGENT".into()],
        },
    )
    .unwrap()
}

#[test]
fn exact_visible_mention_excludes_code_quotes_comments_and_other_handles() {
    for (body, expected) in [
        ("@braid please review", true),
        ("Hello (@braid)!", true),
        ("a@braid", false),
        ("@braid-other", false),
        ("@braid_other", false),
        ("@braid2", false),
        ("@Braid", false),
        ("`@braid`", false),
        ("```text\n@braid\n```", false),
        ("> @braid", false),
        ("<!-- @braid -->", false),
        ("<!-- hidden --> @braid", true),
        ("<!-- hidden --> `@braid`", false),
        ("<!-- hidden --> [review](/@braid)", false),
        ("<!-- hidden --> [@braid](/review)", true),
    ] {
        for handle in ["braid", "@braid"] {
            assert_eq!(has_visible_mention(body, handle), expected, "{body:?}, {handle}");
        }
    }
}

#[test]
fn opening_body_mention_remains_pending_and_agent_echo_cannot_request_attention() {
    let mut opening = payload();
    opening.as_object_mut().unwrap().remove("comment");
    opening["action"] = json!("opened");
    opening["issue"]["body"] = json!("@braid discuss this design");
    let admitted = parse(&opening, "issues");
    assert_eq!(admitted.kind, EventKind::Mention);
    assert!(admitted.mention_candidate);
    assert!(admitted.requires_attention);
    assert_eq!(admitted.origin, "external");
    for (node, login) in
        [("APP", "renamed-bot"), ("renamed-node", "braid[bot]"), ("AGENT", "coding-agent")]
    {
        let mut echo = payload();
        echo["sender"] = json!({"node_id":node,"login":login});
        let admitted = parse(&echo, "issue_comment");
        assert_eq!(admitted.kind, EventKind::OriginEcho);
        assert_eq!(admitted.origin, "agent");
        assert!(!admitted.mention_candidate);
        assert!(!admitted.requires_attention);
        assert!(admitted.reaction_target.is_none());
    }
    let human = parse(&payload(), "issue_comment");
    assert_eq!(human.kind, EventKind::Wake);
    assert!(human.mention_candidate);
    assert!(human.requires_attention);
    let reaction = human.reaction_target.unwrap();
    assert_eq!(reaction.kind, "issue_comment");
    assert_eq!(reaction.database_id, "7");
}

#[test]
fn comment_edits_compare_visible_suffix_instead_of_discarding_the_html_block_line() {
    for (body, expected) in [
        ("<!-- new hidden --> current design", EventKind::Noop),
        ("<!-- new hidden --> changed design", EventKind::Invalidate),
    ] {
        let mut edited = payload();
        edited["action"] = json!("edited");
        edited["changes"] = json!({"body":{"from":"<!-- old hidden --> current design"}});
        edited["comment"]["body"] = json!(body);
        let admitted = parse(&edited, "issue_comment");
        assert_eq!(admitted.kind, expected, "{body}");
        assert_eq!(admitted.requires_attention, expected == EventKind::Invalidate);
    }
}

#[test]
fn human_edit_of_a_braid_authored_body_is_not_an_echo_or_an_urgent_mention() {
    let mut revision = payload();
    revision.as_object_mut().unwrap().remove("comment");
    revision["action"] = json!("edited");
    revision["changes"] = json!({"body":{"from":"old requirements"}});
    revision["issue"]["body"] =
        json!("> **Braid Agent · Braid**\n> Issue Agent\n\nRevised requirements");
    let event = parse(&revision, "issues");
    assert_eq!(event.kind, EventKind::Invalidate);
    assert!(event.requires_attention);
    assert!(!event.mention_candidate);
    assert_eq!(event.origin, "external");
}

#[test]
fn a_child_never_borrows_its_parents_mention_even_when_its_body_is_absent() {
    for name in ["issue_comment", "pull_request_review_comment", "pull_request_review"] {
        let mut p = payload();
        p["issue"]["body"] = json!("parent @braid");
        if name != "issue_comment" {
            p["pull_request"] = p.as_object_mut().unwrap().remove("issue").unwrap();
        }
        let child = if name == "pull_request_review" {
            p["review"] = p.as_object_mut().unwrap().remove("comment").unwrap();
            "review"
        } else {
            "comment"
        };
        p[child]["body"] = Value::Null;
        if child == "comment" {
            let event = parse(&p, name);
            assert_eq!(event.kind, EventKind::Wake);
            assert!(event.requires_attention && event.reaction_target.is_some());
            assert!(!event.mention_candidate);
        }
        p["action"] = json!("edited");
        p["changes"] = json!({"body":{"from":"parent @braid"}});
        p[child].as_object_mut().unwrap().remove("body");
        let event = parse(&p, name);
        assert_eq!(event.kind, EventKind::Invalidate);
        assert!(event.requires_attention);
        assert!(!event.mention_candidate);
    }
}

#[test]
fn only_a_visible_body_edit_can_repeat_a_mention() {
    for (name, field) in [("issues", "issue"), ("pull_request", "pull_request")] {
        let mut p = payload();
        p.as_object_mut().unwrap().remove("comment");
        if field == "pull_request" {
            p[field] = p.as_object_mut().unwrap().remove("issue").unwrap();
        }
        p["action"] = json!("edited");
        p[field]["body"] = json!("<!-- new --> 讨论 @braid");
        p[field]["title"] = json!("new title");
        let hidden = json!({"from":"<!-- old --> 讨论 @braid"});
        for (changes, kind, candidate) in [
            (json!({"body":hidden}), EventKind::Noop, false),
            (json!({"title":{"from":"old"}}), EventKind::Invalidate, false),
            (json!({"title":{"from":"old"},"body":hidden}), EventKind::Invalidate, false),
            (Value::Null, EventKind::Invalidate, false),
            (json!({"body":{"from":"previous @braid"}}), EventKind::Invalidate, true),
        ] {
            p["changes"] = changes;
            let event = parse(&p, name);
            assert_eq!((event.kind, event.mention_candidate), (kind, candidate), "{name} {p}");
            assert_eq!(event.requires_attention, kind == EventKind::Invalidate);
        }
    }
}

#[test]
fn incidental_bodies_on_unrelated_events_cannot_activate_a_work_item() {
    let mut p = payload();
    p.as_object_mut().unwrap().remove("comment");
    p["issue"]["body"] = json!("@braid");
    for (name, action) in [("unrecognized", "opened"), ("issue_dependencies", "created")] {
        p["action"] = json!(action);
        let event = parse(&p, name);
        assert_eq!(event.kind, EventKind::Noop);
        assert!(!event.mention_candidate);
        assert!(!event.requires_attention);
    }
}

#[test]
fn submitting_a_review_remains_an_ordinary_wake() {
    let mut review = payload();
    review["action"] = json!("submitted");
    review["pull_request"] = review.as_object_mut().unwrap().remove("issue").unwrap();
    review["review"] = review.as_object_mut().unwrap().remove("comment").unwrap();
    let event = parse(&review, "pull_request_review");
    assert_eq!(event.kind, EventKind::Wake);
    assert!(event.requires_attention);
    assert!(!event.mention_candidate);
    assert!(event.reaction_target.is_none());
}
