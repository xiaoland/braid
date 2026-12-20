import { expect, it } from "vite-plus/test";
import { buildContext } from "@braid/context";
import { readSnapshot, target, type Query } from "../src/github.ts";

function page(nodes: unknown[], endCursor: string | null = null) {
  return { nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor } };
}
function root(item: unknown) {
  return { data: { repository: { item } } };
}
const note = { id: "c1", author: null, bodyText: "首条", isMinimized: false };
const issue = {
  __typename: "Issue",
  id: "I",
  number: 7,
  title: "旧出口替换",
  repository: { nameWithOwner: "demo/api" },
  state: "OPEN",
  author: { login: "alice" },
  bodyText: "方案 A",
  labels: page([{ name: "draft" }]),
  assignees: page([]),
  comments: page([note]),
};
const thread = {
  __typename: "PullRequestReviewThread",
  id: "T",
  path: "src/main.ts",
  line: 2,
  isResolved: false,
  isCollapsed: false,
  isOutdated: false,
  comments: page([{ ...note, state: "SUBMITTED" }]),
};
const pr = {
  ...issue,
  __typename: "PullRequest",
  id: "P",
  number: 9,
  title: "发布",
  bodyText: "实现",
  baseRefOid: "b",
  headRefOid: "h",
  isDraft: true,
  closingIssuesReferences: page([issue]),
  comments: page([]),
  reviews: page([]),
  reviewThreads: page([thread]),
};

it("reads only the requested repository and number, rejecting paths and arguments", async () => {
  const location = target("demo/api#7");
  expect(location).toEqual({ owner: "demo", name: "api", number: 7 });
  for (const invalid of [
    "demo/api#0",
    "demo/api#7?token",
    "github.com/demo/api#7",
    "demo/api#2147483648",
  ])
    expect(() => target(invalid)).toThrow();
  let calls = 0;
  const snapshot = await readSnapshot(async (_q, vars) => {
    expect(vars).toEqual(location);
    calls++;
    return root(issue);
  }, location);
  expect(calls).toBe(1);
  expect(snapshot).toMatchObject({
    kind: "issue",
    repository: "demo/api",
    id: "I",
    author: "alice",
    body: "方案 A",
    labels: ["draft"],
  });
});

it("keeps the PR head and direct issue but omits hidden discussions and unpublished reviews", async () => {
  const hidden = { ...note, id: "m", bodyText: "secret", isMinimized: true };
  const draft = { ...note, id: "d", bodyText: "unsubmitted", state: "PENDING" };
  const snapshot = await readSnapshot(
    async () =>
      root({
        ...pr,
        comments: page([hidden]),
        reviews: page([draft, { ...note, state: "APPROVED", bodyText: "review result" }]),
        reviewThreads: page([
          {
            ...thread,
            comments: page([draft, { ...note, bodyText: "line comment", state: "SUBMITTED" }]),
          },
          {
            ...thread,
            id: "R",
            isResolved: true,
            comments: page([{ ...hidden, state: "SUBMITTED" }], "more"),
          },
        ]),
      }),
    target("demo/api#9"),
  );
  expect(snapshot).toMatchObject({ kind: "pull_request", state: "draft", head: "h", base: "b" });
  const { text, sections } = await buildContext(snapshot, { maxBytes: 16384 });
  expect(
    sections.filter((s) => s.ref.length === 4).map((s) => [s.ref[2], s.ref[3], s.data.displayId]),
  ).toEqual([
    ["issue", "I", "demo/api#7"],
    ["pull_request", "P", "demo/api#9"],
  ]);
  expect(text).toContain("方案 A");
  expect(text).toContain("review result");
  expect(text).toContain("line comment");
  expect(text).not.toMatch(/secret|unsubmitted/);
});

it("paginates the correct issue and review thread then compares complete reads", async () => {
  const item = {
    ...pr,
    closingIssuesReferences: page([{ ...issue, comments: page([note], "i-next") }]),
    reviewThreads: page([{ ...thread, comments: page([], "t-next") }]),
  };
  const calls: string[] = [];
  const query: Query = async (q, vars) => {
    if (!vars.id) return root(item);
    const key = String(vars.id);
    calls.push(key);
    expect(q).toContain(key === "I" ? "... on Issue" : "... on PullRequestReviewThread");
    expect(vars.cursor).toBe(key === "I" ? "i-next" : "t-next");
    return {
      data: {
        node: { page: page([{ ...note, id: "c2", state: "SUBMITTED", bodyText: key + " extra" }]) },
      },
    };
  };
  const snapshot = await readSnapshot(query, target("demo/api#9"));
  expect(calls).toEqual(["I", "T", "I", "T"]);
  expect(snapshot).toMatchObject({
    issues: [{ comments: [{ body: "首条" }, { body: "I extra" }] }],
    threads: [{ comments: [{ body: "T extra" }] }],
  });
});

it("rejects partial responses, null nodes and missing visibility information", async () => {
  for (const response of [
    { ...root(issue), errors: [{ message: "partial" }] },
    { data: { repository: null } },
    root({ ...issue, comments: page([null]) }),
    root({ ...issue, comments: page([{ ...note, isMinimized: undefined }]) }),
  ])
    await expect(readSnapshot(async () => response, target("demo/api#7"))).rejects.toThrow(
      "不完整",
    );
});

it("aborts on repeated cursors or when an earlier page changes during pagination", async () => {
  const location = target("demo/api#7");
  const first = { ...issue, comments: page([note], "cursor") };
  const same: Query = async (_q, { id }) =>
    id ? { data: { node: { page: page([], "cursor") } } } : root(first);
  await expect(readSnapshot(same, location)).rejects.toThrow("游标");
  let revision = 0;
  const changed: Query = async (_q, { id }) =>
    id ? { data: { node: { page: page([]) } } } : root({ ...first, bodyText: String(++revision) });
  await expect(readSnapshot(changed, location)).rejects.toThrow("内容已变化");
});

it("includes the source Issue once for delivery and review even before GitHub resolves a closing link", async () => {
  const { deliveryContext } = await import("../src/platform.ts");
  const base = {
    repository: "demo/api",
    itemId: "I",
    number: 7,
    base: "b",
    head: "h",
    branch: "braid/issue-7",
    repositoryId: "r",
    actorId: "a",
    actor: "alice",
    target: "worker",
    targetId: "w",
    eventId: "e",
    assignment: "a",
    createdAt: "2026-12-01T10:00:00Z",
  };
  const developer = {
    ...base,
    event: "issue_assigned" as const,
    development: {
      baseBranch: "develop",
      configuredBase: "develop",
      title: issue.title,
      pull: { number: 9, id: "P" },
    },
  };
  const reviewer = {
    ...base,
    event: "review_requested" as const,
    number: 9,
    itemId: "P",
    originIssue: 7,
  };
  for (const linked of [page([]), page([issue])]) {
    const query: Query = async (_query, v) =>
      root(v.number === 7 ? issue : { ...pr, closingIssuesReferences: linked });
    const given = await deliveryContext(query, developer);
    expect(given.text.match(/方案 A/g)).toHaveLength(1);
    expect((await deliveryContext(query, reviewer)).revision).toBe(given.revision);
    await expect(deliveryContext(query, { ...developer, head: "old" })).rejects.toThrow();
  }
});
