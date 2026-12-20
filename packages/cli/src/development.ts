import { z } from "zod";
import { resolveEvent, type Binding, type Configuration } from "./config.ts";
import { actor, parse, target, type Query } from "./github.ts";
import type { Intent } from "./source.ts";

export interface Development {
  baseBranch: string;
  configuredBase: string | null;
  title: string;
  pull?: { number: number; id: string };
  replyOnPull?: boolean;
}

const document = `query Delivery($owner:String!, $name:String!, $base:String!, $branch:String!, $head:String!){
 repository(owner:$owner,name:$name){
  id defaultBranchRef{name target{oid}}
  baseline:ref(qualifiedName:$base){name target{oid}}
  existing:ref(qualifiedName:$branch){target{oid}}
  pullRequests(first:2,states:[OPEN],headRefName:$head){
   nodes{id number author{__typename login} headRepository{id} headRefName headRefOid baseRefName baseRefOid
    comments(last:100){nodes{id createdAt author{__typename login ...on Node{id}} isMinimized body}}
   }
  }
 }
}`;
const oid = z.string().regex(/^[\da-f]{40}$/);
const ref = z.object({ name: z.string(), target: z.object({ oid }) }).nullable();
const pull = z.object({
  id: z.string(),
  number: z.int().positive(),
  author: actor,
  headRepository: z.object({ id: z.string() }).nullable(),
  headRefName: z.string(),
  headRefOid: oid,
  baseRefName: z.string(),
  baseRefOid: oid,
  comments: z.object({
    nodes: z.array(
      z.object({
        id: z.string(),
        createdAt: z.iso.datetime(),
        isMinimized: z.boolean(),
        body: z.string(),
        author: actor,
      }),
    ),
  }),
});
const response = z.object({
  repository: z.object({
    id: z.string(),
    defaultBranchRef: ref,
    baseline: ref,
    existing: z.object({ target: z.object({ oid }) }).nullable(),
    pullRequests: z.object({ nodes: z.array(pull) }),
  }),
});

// Only a configured Issue route can grant this capability. The model never
// chooses the base, branch, repository or existing PR to update.
export async function developmentIntent(
  query: Query,
  issue: Intent,
  title: string,
  options: NonNullable<Binding["development"]>,
  config: Configuration,
  publisher: string,
): Promise<Intent | null> {
  const { owner, name } = target(issue.repository + "#" + issue.number);
  const branch = "braid/issue-" + issue.number;
  const { repository: r } = parse(
    await query(document, {
      owner,
      name,
      base: "refs/heads/" + (options.base ?? branch),
      branch: "refs/heads/" + branch,
      head: branch,
    }),
    response,
  );
  const base = options.base ? r.baseline : r.defaultBranchRef;
  if (
    r.id !== issue.repositoryId ||
    !base ||
    !r.defaultBranchRef ||
    (options.base && options.base !== base.name)
  )
    throw new Error("无法确认开发基线，请核对仓库和绑定分支");
  if (branch === base.name || branch === r.defaultBranchRef.name)
    throw new Error("开发分支与受保护的基线冲突");
  const development: Development = {
    baseBranch: base.name,
    configuredBase: options.base ?? null,
    title,
  };
  const result: Intent = {
    ...issue,
    development,
    branch,
    base: base.target.oid,
    head: base.target.oid,
  };
  const pulls = r.pullRequests.nodes;
  if (!r.existing && !pulls.length) return result;
  const pr = pulls[0];
  if (
    pulls.length !== 1 ||
    !pr ||
    pr.headRepository?.id !== r.id ||
    pr.headRefName !== branch ||
    pr.headRefOid !== r.existing?.target.oid ||
    pr.baseRefName !== base.name ||
    pr.baseRefOid !== base.target.oid ||
    pr.author?.__typename !== "Bot" ||
    pr.author.login.toLowerCase() !== publisher.toLowerCase()
  )
    return null;
  result.head = pr.headRefOid;
  development.pull = { number: pr.number, id: pr.id };
  // An explicit PR address owns its comments, including when paused. Never
  // reinterpret those comments as a second request through the Issue binding.
  if (
    issue.mention ||
    config.bindings.some(
      (b) =>
        b.repository === issue.repository &&
        b.event !== "issue_assigned" &&
        b.target === publisher.toLowerCase() &&
        b.mention === "braid",
    )
  )
    return result;
  for (const comment of pr.comments.nodes) {
    if (
      !comment.author?.id ||
      comment.isMinimized ||
      !/^@braid(?:\s|$)/i.test(comment.body) ||
      comment.author.login.toLowerCase() === publisher.toLowerCase() ||
      comment.createdAt < result.createdAt
    )
      continue;
    const actor = comment.author.login.toLowerCase();
    if (!resolveEvent(config, { ...issue, actor }).matched) continue;
    Object.assign(result, {
      eventId: comment.id,
      createdAt: comment.createdAt,
      actorId: comment.author.id,
      actor,
    });
    development.replyOnPull = true;
  }
  return result;
}
