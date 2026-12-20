import { z } from "zod";
import { type Configuration, type EventInput, event, resolveEvent } from "./config.ts";
import { actor, parse, type Query, type target } from "./github.ts";
import { reviewRequests } from "./reviews.ts";
import { developmentIntent, type Development } from "./development.ts";

export type Intent = EventInput & {
  number: number;
  repositoryId: string;
  itemId: string;
  targetId: string;
  actorId: string;
  eventId: string;
  createdAt: string;
  assignment: string;
  mention?: string;
  head: string;
  base: string;
  branch: string;
  development?: Development;
  originIssue?: number;
};
export function canWrite(i: Pick<Intent, "event" | "development">) {
  return i.event === "pull_request_assigned" || (i.event === "issue_assigned" && !!i.development);
}
export function identity(intent: Intent) {
  return JSON.stringify([
    intent.repositoryId,
    intent.itemId,
    intent.event,
    intent.targetId,
    intent.eventId,
  ]);
}
const id = z.string().min(1);
const login = z.object({ id, login: id });
const assignee = z.object({ id: id.optional() }).nullable();
const change = z.discriminatedUnion("__typename", [
  z.object({
    __typename: z.literal("AssignedEvent"),
    id,
    actor,
    assignee,
    createdAt: z.iso.datetime(),
  }),
  z.object({ __typename: z.literal("UnassignedEvent"), id, assignee }),
  z.object({
    __typename: z.literal("IssueComment"),
    createdAt: z.iso.datetime(),
    id,
    author: actor,
    isMinimized: z.boolean(),
    body: z.string(),
  }),
]);
const common = z.object({
  id,
  state: id,
  assignees: z.object({ nodes: z.array(login), pageInfo: z.object({ hasNextPage: z.boolean() }) }),
  timelineItems: z.object({
    nodes: z.array(change),
    pageInfo: z.object({ hasPreviousPage: z.boolean(), startCursor: z.string().nullable() }),
  }),
});
const repo = z.object({
  id,
  nameWithOwner: id,
  defaultBranchRef: z.object({ name: id }).nullable(),
  issueOrPullRequest: z.discriminatedUnion("__typename", [
    common.extend({ __typename: z.literal("Issue"), title: z.string().optional() }),
    common.extend({
      __typename: z.literal("PullRequest"),
      author: actor.optional(),
      headRefName: id,
      headRefOid: id,
      baseRefOid: id,
      baseRefName: id,
      headRepository: z.object({ id }).nullable(),
    }),
  ]),
});
const fields = `id state assignees(first:100){nodes{id login} pageInfo{hasNextPage}}
timelineItems(last:100,before:$before,itemTypes:[ASSIGNED_EVENT,UNASSIGNED_EVENT,ISSUE_COMMENT]){
  pageInfo{hasPreviousPage startCursor}
  nodes{__typename
    ...on AssignedEvent{id createdAt actor{__typename login ...on Node{id}} assignee{...on User{id}}}
    ...on UnassignedEvent{id assignee{...on User{id}}}
    ...on IssueComment{id createdAt body isMinimized author{__typename login ...on Node{id}}}
  }
}`;
const document = `query Intent($owner:String!, $name:String!, $number:Int!,$before:String){
 repository(owner:$owner,name:$name){id nameWithOwner defaultBranchRef{name}
  issueOrPullRequest(number:$number){__typename
    ...on Issue{${fields} title}
    ...on PullRequest{${fields} author{__typename login} headRefName headRefOid baseRefName baseRefOid headRepository{id}}
  }
 }
}`;

// Native requests and trusted comments addressed to the installed App are separate
// evidence for the same role. Quoted text and the work item's body cannot admit work.
export async function intents(
  query: Query,
  location: ReturnType<typeof target>,
  config: Configuration,
  publisher: string,
  fromPull = false,
): Promise<Intent[]> {
  const { repository: r } = parse(await query(document, location), z.object({ repository: repo }));
  const item = r.issueOrPullRequest,
    repository = r.nameWithOwner.toLowerCase();
  const result: Intent[] = [];
  if (item.state !== "OPEN" || repository !== (location.owner + "/" + location.name).toLowerCase())
    return result;
  const pr = item.__typename === "PullRequest" ? item : null;
  if (fromPull && pr) return [];
  const origin =
    pr &&
    pr.headRepository?.id === r.id &&
    pr.author?.__typename === "Bot" &&
    pr.author.login.toLowerCase() === publisher.toLowerCase() &&
    /^braid\/issue-([1-9]\d{0,9})$/.exec(pr.headRefName);
  const originIssue = origin && Number(origin[1]) <= 2147483647 ? Number(origin[1]) : undefined;
  const common = {
    repository,
    repositoryId: r.id,
    number: location.number,
    itemId: item.id,
    head: pr?.headRefOid ?? "",
    base: pr?.baseRefOid ?? "",
    branch: pr?.headRefName ?? "",
    ...(originIssue ? { originIssue } : {}),
  };
  const eligible = (actor: string) => actor.toLowerCase() !== publisher.toLowerCase();
  if (
    pr &&
    config.bindings.some(
      (b) => b.repository === repository && b.enabled && b.event === "review_requested",
    )
  ) {
    const review = await reviewRequests(query, location, config);
    if (
      review.repositoryId !== r.id ||
      review.pullRequest !== item.id ||
      review.head !== common.head ||
      review.base !== common.base
    )
      throw new Error("PR 在读取期间变动");
    for (const request of review.requests) {
      if ("eventId" in request && request.matched && eligible(request.actor)) {
        result.push({
          ...common,
          event: "review_requested",
          target: request.target.toLowerCase(),
          targetId: request.targetId,
          actor: request.actor,
          actorId: request.actorId,
          eventId: request.eventId,
          createdAt: request.createdAt,
          assignment: request.requestId,
        });
      }
    }
  }
  const changes = item.timelineItems.nodes;
  const writable =
    !pr ||
    (pr.headRepository?.id === r.id &&
      pr.headRefName !== r.defaultBranchRef?.name &&
      pr.headRefName !== pr.baseRefName &&
      !config.bindings.some(
        (b) => b.repository === repository && b.development?.base === pr.headRefName,
      ));
  const assignmentEvent = pr ? "pull_request_assigned" : "issue_assigned";
  async function admit(intent: Intent) {
    const resolved = resolveEvent(config, intent);
    if (!resolved.matched) return;
    if (resolved.development && item.__typename === "Issue") {
      const dev = await developmentIntent(
        query,
        intent,
        item.title ?? "",
        resolved.development,
        config,
        publisher,
      );
      if (dev) result.push(dev);
    } else result.push(intent);
  }
  const addressed = config.bindings.filter(
    (b) =>
      b.repository === repository &&
      b.target === publisher.toLowerCase() &&
      (b.event === assignmentEvent || (pr && b.event === "review_requested")),
  );
  for (const b of addressed) {
    if (!b.mention || !b.enabled || (b.event === "pull_request_assigned" && !writable)) continue;
    const c = changes.findLast(
      (c) =>
        c.__typename === "IssueComment" &&
        !c.isMinimized &&
        c.author?.id &&
        eligible(c.author.login) &&
        b.allow.includes(c.author.login.toLowerCase()) &&
        /^@([\w-]+)(?:\s|$)/.exec(c.body)?.[1]?.toLowerCase() === b.mention,
    );
    if (c?.__typename !== "IssueComment" || !c.author?.id) continue;
    await admit({
      ...common,
      event: b.event,
      target: b.target,
      targetId: b.target,
      actor: c.author.login.toLowerCase(),
      actorId: c.author.id,
      assignment: "",
      eventId: c.id,
      createdAt: c.createdAt,
      mention: b.mention,
    });
  }
  if (!writable) return result;
  if (item.assignees.pageInfo.hasNextPage) throw new Error("指派超过 100 人，无法确认");
  // A long conversation can push the current assignment past the first timeline page.
  // Only walk back as far as the latest assignment change for each bound user.
  const assigned = item.assignees.nodes.filter((u) =>
    config.bindings.some(
      (b) =>
        b.enabled &&
        b.repository === repository &&
        b.target === u.login.toLowerCase() &&
        b.event === assignmentEvent,
    ),
  );
  let page = item.timelineItems.pageInfo;
  const visited = new Set<string>();
  while (
    page.hasPreviousPage &&
    assigned.some(
      (u) => !changes.some((c) => c.__typename !== "IssueComment" && c.assignee?.id === u.id),
    )
  ) {
    const before = page.startCursor;
    if (!before || visited.has(before)) throw new Error("GitHub 指派记录分页不完整");
    visited.add(before);
    const earlier = parse(
      await query(document, { ...location, before }),
      z.object({ repository: repo }),
    ).repository;
    const previous = earlier.issueOrPullRequest;
    if (
      earlier.id !== r.id ||
      previous.id !== item.id ||
      previous.state !== item.state ||
      JSON.stringify(previous.assignees) !== JSON.stringify(item.assignees)
    )
      throw new Error("读取时指派已变化");
    changes.unshift(...previous.timelineItems.nodes);
    page = previous.timelineItems.pageInfo;
  }
  for (const user of assigned) {
    const index = changes.findLastIndex(
      (c) => c.__typename !== "IssueComment" && (!c.assignee?.id || c.assignee.id === user.id),
    );
    const assignment = changes[index];
    if (
      assignment?.__typename !== "AssignedEvent" ||
      assignment.assignee?.id !== user.id ||
      !assignment.actor?.id
    )
      continue;
    const input = event.parse({
      repository,
      event: assignmentEvent,
      target: user.login,
      actor: assignment.actor.login,
    });
    const resolved = resolveEvent(config, input);
    if (!eligible(input.actor) || !resolved.matched) continue;
    const intent = {
      ...common,
      ...input,
      targetId: user.id,
      actorId: assignment.actor.id,
      assignment: assignment.id,
      eventId: assignment.id,
      createdAt: assignment.createdAt,
    };
    for (const c of changes.slice(index + 1)) {
      if (addressed.some((b) => b.mention === "braid")) break;
      if (
        c.__typename !== "IssueComment" ||
        !c.author?.id ||
        c.isMinimized ||
        !/^@braid(?:\s|$)/i.test(c.body) ||
        !eligible(c.author.login)
      )
        continue;
      const actor = c.author.login.toLowerCase();
      if (resolveEvent(config, { ...input, actor }).matched)
        Object.assign(intent, {
          actor,
          actorId: c.author.id,
          eventId: c.id,
          createdAt: c.createdAt,
        });
    }
    await admit(intent);
  }
  // A PR created for an assigned Issue can receive follow-ups on the PR itself.
  // The branch name only locates the Issue. Re-check both objects and the live assignment.

  if (
    originIssue &&
    config.bindings.some(
      (b) => !b.mention && b.development && b.repository === repository && b.enabled,
    ) &&
    !result.some((i) => i.event === "pull_request_assigned")
  ) {
    const linked = await intents(
      query,
      { ...location, number: originIssue },
      config,
      publisher,
      true,
    );
    result.push(
      ...linked.filter((i) => i.development?.pull?.id === item.id && i.development.replyOnPull),
    );
  }
  return result;
}
