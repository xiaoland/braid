import { it, expect } from "vite-plus/test";
import { intents } from "../src/source.ts";
import { configuration } from "../src/config.ts";
import { checkoutLinks, finalAnswer } from "../src/worker.ts";

const actor = { id: "actor", login: "caller[bot]" };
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
    allow: [actor.login, publisher],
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
async function read(nodes: unknown[], overrides = {}, previous?: unknown[]) {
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
    config,
    publisher,
  );
}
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
    { author: { id: "bot", login: publisher } },
    { isMinimized: true },
    { body: "> @braid do this" },
    { author: { id: "x", login: "guest" } },
  ]) {
    expect(await read([assignment, { ...comment, ...edit }])).toMatchObject([
      { eventId: "assignment" },
    ]);
  }
  for (const actor of [null, { login: "guest", id: "other" }, { login: publisher, id: "p" }]) {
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
