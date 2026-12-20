import { z } from "zod";
import { event, resolveEvent, type Configuration } from "./config.ts";
import { actor, parse, type Query, type target } from "./github.ts";

// Request and event IDs have different meanings. Read both in one response.
// The active list is authoritative. History supplies attribution, never new work.
const document = `query Review($owner:String!, $name:String!, $number:Int!){
  repository(owner:$owner,name:$name){
    nameWithOwner id
    pullRequest(number:$number){
      id state headRefOid baseRefOid
      reviewRequests(first:100) { nodes { id requestedReviewer { ...Target } } pageInfo { hasNextPage } }
      timelineItems(last:100,itemTypes:[REVIEW_REQUESTED_EVENT,REVIEW_REQUEST_REMOVED_EVENT]){
        nodes { __typename
          ... on ReviewRequestedEvent { id createdAt actor { __typename login ... on Node { id } } requestedReviewer { ...Target } }
          ... on ReviewRequestRemovedEvent { id requestedReviewer { ...Target } }
        }
      }
    }
  }
}
fragment Target on RequestedReviewer {
  __typename
  ... on User { id login }
  ... on Bot { id login }
  ... on Team { id slug organization {login} }
}`;
const id = z.string().min(1);
const reviewer = z
  .discriminatedUnion("__typename", [
    z.object({ __typename: z.enum(["User", "Bot"]), id, login: id }),
    z.object({
      __typename: z.literal("Team"),
      id,
      slug: id,
      organization: z.object({ login: id }),
    }),
    z.object({ __typename: z.literal("Mannequin") }),
  ])
  .nullable();
const common = z.object({ id, requestedReviewer: reviewer });
const change = z.discriminatedUnion("__typename", [
  common.extend({
    __typename: z.literal("ReviewRequestedEvent"),
    createdAt: z.iso.datetime(),
    actor,
  }),
  common.extend({ __typename: z.literal("ReviewRequestRemovedEvent") }),
]);
const repository = z.object({
  id,
  nameWithOwner: id,
  pullRequest: z.object({
    id,
    state: z.enum(["OPEN", "CLOSED", "MERGED"]),
    headRefOid: id,
    baseRefOid: id,
    reviewRequests: z.object({
      nodes: z.array(common),
      pageInfo: z.object({ hasNextPage: z.boolean() }),
    }),
    timelineItems: z.object({ nodes: z.array(change) }),
  }),
});

export async function reviewRequests(
  query: Query,
  location: ReturnType<typeof target>,
  config: Configuration,
) {
  const data = parse(await query(document, location), z.object({ repository })).repository;
  const {
    id: pullRequest,
    state,
    headRefOid: head,
    baseRefOid: base,
    reviewRequests: active,
    timelineItems,
  } = data.pullRequest;
  if (active.pageInfo.hasNextPage)
    throw new Error("评审请求超过单次读取上限，已放弃不完整的预览。");
  const requests = active.nodes.map(({ id: requestId, requestedReviewer: person }) => {
    if (!person || person.__typename === "Mannequin")
      return { requestId, matched: false, reason: "无法确认评审对象。" };
    const target =
      person.__typename === "Team"
        ? person.organization.login + "/" + person.slug
        : person.__typename === "Bot" && !person.login.endsWith("[bot]")
          ? person.login + "[bot]"
          : person.login;
    const info = { requestId, target, targetId: person.id };
    if (state !== "OPEN") return { ...info, matched: false, reason: "PR 已关闭或合并。" };
    // A more recent hidden event could be a removal or a new request for the same reviewer.
    const last = timelineItems.nodes.findLast(
      ({ requestedReviewer: r }) => !r || r.__typename === "Mannequin" || r.id === person.id,
    );
    if (
      !last?.requestedReviewer ||
      last.requestedReviewer.__typename === "Mannequin" ||
      last.__typename !== "ReviewRequestedEvent" ||
      !last.actor?.id
    )
      return {
        ...info,
        matched: false,
        reason: "无法从最近 100 条评审请求变更确认发起人和对应事件。",
      };
    const input = event.parse({
      repository: data.nameWithOwner,
      event: "review_requested",
      target,
      actor: last.actor.login,
    });
    return {
      ...info,
      eventId: last.id,
      createdAt: last.createdAt,
      actorId: last.actor.id,
      actor: input.actor,
      ...resolveEvent(config, input),
    };
  });
  return {
    version: config.version,
    repository: data.nameWithOwner,
    repositoryId: data.id,
    pullRequest,
    number: location.number,
    state,
    base,
    head,
    requests,
  };
}
