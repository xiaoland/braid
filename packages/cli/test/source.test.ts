import { it, expect } from "vite-plus/test";
import { intents } from "../src/source.ts";
import { configuration } from "../src/config.ts";
import { checkoutLinks, finalAnswer } from "../src/worker.ts";

const actor = { __typename: "Bot", id: "actor", login: "caller" };
const user = { id: "user", login: "worker" };
const publisher = "publisher[bot]";
const createdAt = "2026-12-01T10:00:00Z";
const assignment = {
  __typename: "AssignedEvent",
  id: "assignment",
  createdAt,
  actor,
  assignee: user,
};
const comment = {
  __typename: "IssueComment",
  id: "comment",
  createdAt,
  author: actor,
  isMinimized: false,
  body: "@braid please update",
};
const config = configuration.parse({
  version: 1,
  agents: [{ name: "agent", runtime: "codex", instructions: "role" }],
  bindings: ["issue_assigned", "pull_request_assigned"].map((event) => ({
    repository: "org/project",
    target: "worker",
    allow: ["caller[bot]", publisher],
    agent: "agent",
    event,
  })),
});
const pr = {
  __typename: "PullRequest",
  headRepository: { id: "repo" },
  headRefName: "feature",
  baseRefName: "next",
  headRefOid: "head",
  baseRefOid: "base",
};
async function read(nodes: unknown[], overrides = {}, previous?: unknown[], routes = config) {
  const item = {
    __typename: "Issue",
    id: "issue",
    state: "OPEN",
    assignees: { nodes: [user], pageInfo: { hasNextPage: false } },
    timelineItems: {
      nodes,
      pageInfo: { hasPreviousPage: !!previous, startCursor: previous ? "next" : null },
    },
    ...overrides,
  };
  return intents(
    async (_doc, variables) => ({
      data: {
        repository: {
          nameWithOwner: "org/project",
          id: "repo",
          defaultBranchRef: { name: "main" },
          issueOrPullRequest: variables.before
            ? {
                ...item,
                timelineItems: {
                  nodes: previous,
                  pageInfo: { hasPreviousPage: false, startCursor: null },
                },
              }
            : item,
        },
      },
    }),
    { owner: "org", name: "project", number: 17 },
    routes,
    publisher,
  );
}
const addressed = configuration.parse({
  ...config,
  bindings: config.bindings.map((b) => ({ ...b, target: publisher, mention: "braid" })),
});
it("accepts a trusted comment addressed to this App without assigning the human", async () => {
  const unassigned = { assignees: { nodes: [], pageInfo: { hasNextPage: false } } };
  const call = (nodes: unknown[], item = {}, routes = addressed) =>
    read(nodes, { ...unassigned, ...item }, undefined, routes);
  expect(await call([assignment])).toEqual([]);
  expect(await call([comment])).toMatchObject([
    {
      event: "issue_assigned",
      eventId: comment.id,
      actorId: "actor",
      target: publisher,
      mention: "braid",
      head: "",
    },
  ]);
  expect(
    await call([comment, { ...comment, id: "again", body: "@BRAID\n继续" }], pr),
  ).toMatchObject([{ event: "pull_request_assigned", eventId: "again", head: "head" }]);
  for (const edit of [
    { body: "> @braid" },
    { body: "@braid-review" },
    { body: "\u0060@braid\u0060" },
    { body: "see @braid" },
    { isMinimized: true },
    { author: null },
    { author: { ...actor, login: "publisher" } },
    { author: { ...actor, login: "unknown" } },
  ])
    expect(await call([{ ...comment, ...edit }])).toEqual([]);
  for (const edit of [{ enabled: false }, { target: "different[bot]" }, { mention: undefined }]) {
    expect(
      await call(
        [comment],
        {},
        configuration.parse({
          ...addressed,
          bindings: addressed.bindings.map((b) => ({ ...b, ...edit })),
        }),
      ),
    ).toEqual([]);
  }
  expect(await call([comment], { state: "CLOSED" })).toEqual([]);
  for (const edit of [
    { headRefName: "main" },
    { headRefName: "next" },
    { headRepository: null },
    { headRepository: { id: "fork" } },
  ])
    expect(await call([comment], { ...pr, ...edit })).toEqual([]);
});
it("rejects ambiguous PR mentions and cannot grant an App fallback to an ordinary user", () => {
  for (const other of [{ event: "review_requested" }, { target: "person", mention: "other" }])
    expect(() =>
      configuration.parse({
        ...addressed,
        bindings: [...addressed.bindings, { ...addressed.bindings[1], ...other }],
      }),
    ).toThrow();
});
it("finds an earlier assignment across long discussions", async () => {
  const page = Array.from({ length: 100 }, (_, n) => ({ ...comment, id: "c" + n }));
  expect(await read(page, {}, [assignment])).toMatchObject([
    { assignment: "assignment", eventId: "c99" },
  ]);
});
it("only accepts authenticated direct assignments and authorized follow-ups", async () => {
  expect(await read([comment])).toEqual([]);
  expect(await read([assignment, comment])).toMatchObject([
    { eventId: "comment", assignment: "assignment", actorId: "actor" },
  ]);
  for (const edit of [
    { author: { __typename: "Bot", id: "bot", login: "publisher" } },
    { isMinimized: true },
    { body: "> @braid do this" },
    { author: { __typename: "User", id: "x", login: "guest" } },
  ]) {
    expect(await read([assignment, { ...comment, ...edit }])).toMatchObject([
      { eventId: "assignment" },
    ]);
  }
  for (const actor of [
    null,
    { __typename: "User", login: "guest", id: "other" },
    { __typename: "Bot", login: "publisher", id: "p" },
    { __typename: "User", login: "caller", id: "u" },
  ]) {
    expect(await read([{ ...assignment, actor }, comment])).toEqual([]);
  }
  expect(await read([assignment, { ...assignment, __typename: "UnassignedEvent" }])).toEqual([]);
  expect(await read([assignment], { state: "CLOSED" })).toEqual([]);
});
it("restricts implementation to a same-repository non-default PR branch", async () => {
  expect(await read([assignment], pr)).toMatchObject([
    { event: "pull_request_assigned", branch: "feature", head: "head" },
  ]);
  for (const edit of [
    { headRefName: "main" },
    { headRefName: "next" },
    { headRepository: null },
    { headRepository: { id: "fork" } },
  ]) {
    expect(await read([assignment], { ...pr, ...edit })).toEqual([]);
  }
});
it("publishes the final answer without OAR progress messages", () => {
  expect(
    finalAnswer([
      { text: "progress", phase: "commentary" },
      { text: "answer", phase: "final_answer" },
    ]),
  ).toBe("answer");
  expect(finalAnswer([{ text: "progress", phase: "commentary" }])).toBe("");
  expect(finalAnswer([{ text: "one" }, { text: "two" }])).toBe("two");
});

it("links review locations to the reviewed commit and keeps proposed files repository-relative", () => {
  const root = "/tmp/job.1";
  const base = "https://github.com/demo/api/blob/head";
  const input =
    "[排序](/tmp/job.1/src/a b.py:54) [doc](file:///tmp/job.1/README.md) /tmp/job.1/other";
  expect(checkoutLinks(input, root, base)).toBe(
    "[排序](" + base + "/src/a%20b.py#L54) [doc](" + base + "/README.md) other",
  );
  expect(checkoutLinks("[src](/tmp/job.1/new.ts)", root)).toBe("src (`new.ts`)");
  expect(checkoutLinks("[web](https://example.com) [doc](/tmp/job.10/a)", root, base)).toBe(
    "[web](https://example.com) [doc](/tmp/job.10/a)",
  );
  expect(checkoutLinks("[x](/tmp/job.1/../x)", root, base)).not.toContain(base);
});

it("checks both the active Issue assignment and App-owned branch before continuing from a PR", async () => {
  const dev = configuration.parse({
    ...config,
    bindings: [{ ...config.bindings[0], development: { base: "develop" } }],
  });
  const base = "a".repeat(40),
    head = "b".repeat(40);
  const role = {
    __typename: "Issue",
    id: "issue",
    title: "Fix a release",
    state: "OPEN",
    assignees: { nodes: [user], pageInfo: { hasNextPage: false } },
    timelineItems: { nodes: [assignment], pageInfo: { hasPreviousPage: false, startCursor: null } },
  };
  const branch = "braid/issue-17";
  const follow = { ...comment, createdAt: "2026-12-01T10:01:00Z", id: "follow" };
  const existing = {
    ...pr,
    number: 18,
    id: "pr",
    baseRefName: "develop",
    baseRefOid: base,
    headRefName: branch,
    headRefOid: head,
    author: { __typename: "Bot", login: "publisher" },
    comments: {
      nodes: [
        follow,
        { ...follow, id: "spoof", author: { __typename: "User", login: "caller", id: "x" } },
      ],
    },
  };
  const state = {
    id: "repo",
    nameWithOwner: "org/project",
    defaultBranchRef: { name: "main", target: { oid: head } },
    baseline: { name: "develop", target: { oid: base } },
    existing: null as null | { target: { oid: string } },
    pullRequests: { nodes: [] as (typeof existing)[] },
  };
  const readDev = (number = 17) =>
    intents(
      async (_, v) => ({
        data: {
          repository: {
            ...state,
            issueOrPullRequest:
              v.number === 17
                ? role
                : { ...role, ...existing, assignees: { ...role.assignees, nodes: [] } },
          },
        },
      }),
      { owner: "org", name: "project", number },
      dev,
      publisher,
    );
  expect(await readDev()).toMatchObject([
    { head: base, base, branch, development: { baseBranch: "develop" } },
  ]);
  state.existing = { target: { oid: head } };
  expect(await readDev()).toEqual([]);
  state.pullRequests.nodes = [existing];
  const next = await readDev(18);
  expect(next).toMatchObject([
    {
      number: 17,
      eventId: "follow",
      actor: "caller[bot]",
      head,
      development: { pull: { number: 18 }, replyOnPull: true },
    },
  ]);
  expect(await readDev()).toEqual(next);
  existing.author.__typename = "User";
  expect(await readDev()).toEqual([]);
  existing.author.__typename = "Bot";
  state.existing.target.oid = base;
  expect(await readDev()).toEqual([]);
  state.existing.target.oid = head;
  role.assignees.nodes = [];
  expect(await readDev(18)).toEqual([]);
  Object.assign(dev.bindings[0]!, { target: publisher, mention: "braid" });
  Object.assign(role.timelineItems, { nodes: [comment] });
  expect(await readDev(18)).toEqual([]);
  expect(await readDev()).toMatchObject([
    { eventId: "comment", head, development: { pull: { number: 18 } } },
  ]);
  state.existing = null;
  state.pullRequests.nodes = [];
  expect(await readDev()).toMatchObject([
    { eventId: "comment", base, head: base, branch, development: { baseBranch: "develop" } },
  ]);
});
it("keeps discussion read-only unless an Issue binding explicitly permits development", async () => {
  expect((await read([assignment]))[0]?.head).toBe("");
  for (const edit of [
    { event: "review_requested" },
    { event: "pull_request_assigned" },
    { development: { base: "../main" } },
    { development: { base: "refs/heads/main" } },
  ]) {
    expect(() =>
      configuration.parse({
        ...config,
        bindings: [{ ...config.bindings[0], development: {}, ...edit }],
      }),
    ).toThrow();
  }
});

it("renders generated review pages as local references alongside pinned source links", () => {
  const root = "/tmp/job.1";
  const materials = root + "/braid-review-test";
  const base = "https://github.com/demo/api/blob/head";
  const input = [
    "[补丁](" + materials + "/patch-17.diff:8)",
    "[索引](file://" + materials + "/index-1.txt#L2)",
    "[源码](" + root + "/braid-review-test-data/src.ts#L4)",
  ].join("\n");
  expect(checkoutLinks(input, root, base, materials)).toBe(
    [
      "补丁（本地评审材料 `patch-17.diff:8`）",
      "索引（本地评审材料 `index-1.txt#L2`）",
      "[源码](" + base + "/braid-review-test-data/src.ts#L4)",
    ].join("\n"),
  );
});
