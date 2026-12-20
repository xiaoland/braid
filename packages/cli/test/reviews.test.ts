import { it, expect } from "vite-plus/test";
import { configuration } from "../src/config.ts";
import { reviewRequests } from "../src/reviews.ts";

const location = { owner: "example", name: "api", number: 42 };
const team = { __typename: "Team", id: "T", slug: "reviewers", organization: { login: "EXAMPLE" } };
const current = { id: "active", requestedReviewer: team };
const request = {
  __typename: "ReviewRequestedEvent",
  id: "first",
  createdAt: "2026-12-01T10:00:00Z",
  actor: { __typename: "User", id: "u", login: "planner" },
  requestedReviewer: team,
};
const removed = { __typename: "ReviewRequestRemovedEvent", id: "removed", requestedReviewer: team };
const config = configuration.parse({
  version: 4,
  agents: [{ name: "reviewer", runtime: "codex", instructions: "Review." }],
  bindings: [
    {
      repository: "example/api",
      event: "review_requested",
      target: "example/reviewers",
      agent: "reviewer",
      allow: ["planner"],
    },
  ],
});
function read(
  history: unknown[],
  active: unknown[] = [current],
  state = "OPEN",
  hasNextPage = false,
) {
  const pullRequest = {
    id: "PR",
    headRefOid: "head",
    baseRefOid: "base",
    state,
    reviewRequests: { nodes: active, pageInfo: { hasNextPage } },
    timelineItems: { nodes: history },
  };
  return reviewRequests(
    async () => ({ data: { repository: { nameWithOwner: "example/api", id: "R", pullRequest } } }),
    location,
    config,
  );
}

it("distinguishes re-request on the same head, even if other targets have newer activity", async () => {
  const first = await read([request]);
  const again = { ...request, id: "again" };
  const other = {
    ...request,
    id: "different",
    requestedReviewer: { __typename: "User", id: "U", login: "reviewers" },
  };
  const latest = await read([request, removed, again, other]);
  expect(first.requests[0]).toMatchObject({ matched: true, eventId: "first" });
  expect(latest).toMatchObject({
    version: 4,
    head: first.head,
    requests: [
      {
        requestId: "active",
        matched: true,
        eventId: "again",
        actorId: "u",
        targetId: "T",
        agent: "reviewer",
      },
    ],
  });
  expect((await read([request, removed], [])).requests).toEqual([]);
});

it("does not attribute the current request to an older authorized actor", async () => {
  for (const history of [
    [],
    [request, removed],
    [request, { ...request, actor: null }],
    [request, { ...request, requestedReviewer: null }],
    [
      request,
      { ...request, id: "next", actor: { __typename: "User", login: "guest", id: "other" } },
    ],
    [{ ...request, requestedReviewer: { ...team, id: "T2" } }],
  ])
    expect((await read(history)).requests[0]?.matched).toBe(false);
  expect((await read([request], [current], "MERGED")).requests[0]?.matched).toBe(false);
  await expect(read([request], [current], "OPEN", true)).rejects.toThrow("不完整");
});
