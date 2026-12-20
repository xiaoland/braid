import type { Comment, Issue, PullRequest, Snapshot, Thread } from "@braid/context";
import { z } from "zod";

type Variables = Record<string, string | number>;
export type Query = (query: string, variables: Variables) => Promise<unknown>;

// GraphQL exposes a Bot by slug, REST and binding declarations use slug[bot].
// Never conflate that principal with the human who owns the same login.
export const actor = z
  .object({
    __typename: z.string(),
    login: z.string().min(1),
    id: z.string().min(1).optional(),
  })
  .nullable()
  .transform((a) => {
    if (!a || (a.__typename !== "User" && a.__typename !== "Bot")) return null;
    return {
      ...a,
      login: a.__typename === "Bot" && !a.login.endsWith("[bot]") ? a.login + "[bot]" : a.login,
    };
  });

export function github(token: string): Query {
  return async (query, variables) => {
    const response = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "user-agent": "braid",
      },
      body: JSON.stringify({ query, variables }),
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok)
      throw new Error(`GitHub 返回 HTTP ${response.status}，请检查登录和仓库权限。`);
    return response.json();
  };
}

export function target(value: string) {
  const match = /^([\w-]+)\/([\w.-]+)#([1-9]\d*)$/.exec(value);
  if (!match || match[2] === "." || match[2] === ".." || Number(match[3]) > 2_147_483_647)
    throw new Error("请使用 owner/repo#123 指定 GitHub Issue 或 PR。");
  return { owner: match[1]!, name: match[2]!, number: Number(match[3]) };
}

// Keep each connection's first page, continuation projection and parser together.
const pageInfo = z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() });
function connection<T>(field: string, selection: string, node: z.ZodType<T>, size = 50) {
  const projection = `{ nodes { ${selection} } pageInfo { hasNextPage endCursor } }`;
  const schema = z.object({ nodes: z.array(node), pageInfo });
  return {
    first: `${field}(first:${size}) ${projection}`,
    schema,
    async all(
      query: Query,
      parent: { id: string; __typename: string },
      page: z.output<typeof schema>,
    ): Promise<T[]> {
      const result = [...page.nodes];
      const visited = new Set<string>();
      while (page.pageInfo.hasNextPage) {
        const cursor = page.pageInfo.endCursor;
        if (!cursor || visited.has(cursor))
          throw new Error("GitHub 分页游标无效，已放弃不完整的上下文。");
        visited.add(cursor);
        // __typename has been checked against literal types in the parent schema.
        const next = await query(
          `query More($id: ID!, $cursor: String!) {
          node(id: $id) { ... on ${parent.__typename} { page: ${field}(first:100,after:$cursor) ${projection} } }
        }`,
          { id: parent.id, cursor },
        );
        page = parse(next, z.object({ node: z.object({ page: schema }) })).node.page;
        result.push(...page.nodes);
      }
      return result;
    },
  };
}

export function parse<T>(response: unknown, schema: z.ZodType<T>): T {
  const result = z
    .object({ errors: z.array(z.unknown()).max(0).optional(), data: schema })
    .safeParse(response);
  if (!result.success) throw new Error("GitHub 数据不完整或无权读取，未生成上下文。");
  return result.data.data;
}

const id = z.string().min(1);
const profile = z.object({ login: id });
const message = z.object({
  id,
  author: profile.nullable(),
  bodyText: z.string(),
  isMinimized: z.boolean(),
});
const messageFields = "id author{login} bodyText isMinimized";
const labels = connection("labels", "name", z.object({ name: z.string() }));
const assignees = connection("assignees", "login", profile);
const comments = connection("comments", messageFields, message);
const reviews = connection(
  "reviews",
  messageFields + " state",
  message.extend({
    state: z.enum(["APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED", "PENDING"]),
  }),
);
const replies = connection(
  "comments",
  messageFields + " state",
  message.extend({ state: z.enum(["PENDING", "SUBMITTED"]) }),
  20,
);
const threads = connection(
  "reviewThreads",
  `__typename id path line isResolved isCollapsed isOutdated ${replies.first}`,
  z.object({
    __typename: z.literal("PullRequestReviewThread"),
    id,
    path: z.string(),
    line: z.int().nullable(),
    isResolved: z.boolean(),
    isCollapsed: z.boolean(),
    isOutdated: z.boolean(),
    comments: replies.schema,
  }),
  25,
);
const fields = `__typename id number repository{nameWithOwner} title bodyText state author{login}
  ${labels.first} ${assignees.first} ${comments.first}`;
const item = z.object({
  id,
  number: z.int().positive(),
  repository: z.object({ nameWithOwner: id }),
  title: z.string(),
  bodyText: z.string(),
  author: profile.nullable(),
  labels: labels.schema,
  assignees: assignees.schema,
  comments: comments.schema,
});
const issue = item.extend({ __typename: z.literal("Issue"), state: z.enum(["OPEN", "CLOSED"]) });
const linked = connection("closingIssuesReferences", fields, issue, 10);
const pr = item.extend({
  __typename: z.literal("PullRequest"),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  isDraft: z.boolean(),
  baseRefOid: id,
  headRefOid: id,
  closingIssuesReferences: linked.schema,
  reviews: reviews.schema,
  reviewThreads: threads.schema,
});
const root = z.object({
  repository: z.object({ item: z.discriminatedUnion("__typename", [issue, pr]) }),
});
const document = `query Context($owner:String!, $name:String!, $number:Int!) {
  repository(owner:$owner, name:$name) {
    item: issueOrPullRequest(number:$number) {
      ... on Issue { ${fields} }
      ... on PullRequest {
        ${fields} isDraft baseRefOid headRefOid ${linked.first} ${reviews.first} ${threads.first}
      }
    }
  }
}`;

function comment(row: z.infer<typeof message>): Comment {
  const key = { id: row.id, author: row.author?.login ?? null };
  return row.isMinimized
    ? { ...key, visibility: "hidden" }
    : { ...key, visibility: "visible", body: row.bodyText };
}

async function common(query: Query, row: z.infer<typeof issue> | z.infer<typeof pr>) {
  return {
    source: "github.com",
    repository: row.repository.nameWithOwner,
    id: row.id,
    displayId: row.repository.nameWithOwner + "#" + row.number,
    title: row.title,
    body: row.bodyText,
    author: row.author?.login ?? null,
    labels: (await labels.all(query, row, row.labels)).map((label) => label.name),
    assignees: (await assignees.all(query, row, row.assignees)).map((a) => a.login),
    comments: (await comments.all(query, row, row.comments)).map(comment),
  };
}

async function readIssue(query: Query, row: z.infer<typeof issue>): Promise<Issue> {
  return {
    ...(await common(query, row)),
    kind: "issue",
    state: row.state === "OPEN" ? "open" : "closed",
  };
}

async function readPullRequest(query: Query, row: z.infer<typeof pr>): Promise<PullRequest> {
  const issues: Issue[] = [];
  for (const associated of await linked.all(query, row, row.closingIssuesReferences)) {
    issues.push(await readIssue(query, associated));
  }
  const discussion: Thread[] = [];
  for (const thread of await threads.all(query, row, row.reviewThreads)) {
    const notes =
      thread.isResolved || thread.isCollapsed
        ? []
        : await replies.all(query, thread, thread.comments);
    discussion.push({
      id: thread.id,
      path: thread.path,
      line: thread.line,
      resolved: thread.isResolved,
      collapsed: thread.isCollapsed,
      outdated: thread.isOutdated,
      comments: notes.filter((note) => note.state === "SUBMITTED").map(comment),
    });
  }
  const published = (await reviews.all(query, row, row.reviews)).filter(
    (r) => r.state !== "PENDING",
  );
  return {
    ...(await common(query, row)),
    kind: "pull_request",
    state:
      row.state === "MERGED"
        ? "merged"
        : row.state === "CLOSED"
          ? "closed"
          : row.isDraft
            ? "draft"
            : "open",
    base: row.baseRefOid,
    head: row.headRefOid,
    issues,
    threads: discussion,
    reviews: published.map((r) => ({ ...comment(r), decision: r.state })),
  };
}

export async function readSnapshot(
  query: Query,
  location: ReturnType<typeof target>,
): Promise<Snapshot> {
  let requests = 0;
  const read: Query = (q, vars) => {
    requests++;
    return query(q, vars);
  };
  async function load() {
    const {
      repository: { item },
    } = parse(await read(document, location), root);
    return item.__typename === "Issue" ? readIssue(read, item) : readPullRequest(read, item);
  }
  const snapshot = await load();
  // One GraphQL response is sufficient. Pagination can otherwise mix old and new pages.
  if (requests > 1 && JSON.stringify(snapshot) !== JSON.stringify(await load())) {
    throw new Error("分页时 GitHub 内容已变化，请重新读取。");
  }
  return snapshot;
}
