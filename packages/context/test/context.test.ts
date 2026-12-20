import { expect, it } from "vite-plus/test";
import {
  buildContext,
  compareContext,
  ContextTooLarge,
  type Comment,
  type Issue,
  type PullRequest,
} from "../src/index.js";

const budget = { maxBytes: 100_000 };
const note: Comment = { id: "1", author: "alice", visibility: "visible", body: "comment text" };
const issue: Issue = {
  source: "forge",
  repository: "lib",
  kind: "issue",
  id: "17",
  state: "open",
  title: "导入设置",
  body: "方案 A",
  author: "alice",
  labels: ["api", "design"],
  assignees: ["bea"],
  comments: [note],
};
const pr: PullRequest = {
  source: "forge",
  repository: "app",
  kind: "pull_request",
  id: "42",
  state: "open",
  title: "导入器",
  body: "实现",
  author: "bea",
  labels: [],
  assignees: [],
  base: "base1",
  head: "head2",
  issues: [issue],
  comments: [{ ...note, body: "PR discussion" }],
  reviews: [{ ...note, decision: "comment", body: "review text" }],
  threads: [
    {
      id: "t",
      path: "main.ts",
      line: 4,
      resolved: false,
      collapsed: false,
      outdated: true,
      comments: [{ ...note, body: "line discussion" }],
    },
  ],
};

it("rebuilds PR memory after an edit to a directly associated issue", async () => {
  const a = await buildContext(pr, budget);
  const b = await buildContext({ ...pr, issues: [{ ...issue, body: "方案 B" }] }, budget);
  expect(a.text).toContain("方案 A");
  expect(b.text).not.toContain("方案 A");
  expect(b.text.indexOf("方案 B")).toBeGreaterThan(-1);
  expect(b.text.indexOf("方案 B")).toBeLessThan(b.text.indexOf("实现"));
  expect(JSON.stringify(b.manifest)).not.toContain("方案 B");
  expect(b.revision).not.toBe(a.revision);
  expect(compareContext(a.manifest, b.manifest)).toEqual({
    added: [],
    changed: [["forge", "lib", "issue", "17"]],
    removed: [],
    reordered: false,
  });
});

it("keeps the status but omits inaccessible bodies even when the source retains them", async () => {
  const before = await buildContext(pr, budget);
  const after = await buildContext(
    {
      ...pr,
      issues: [{ ...issue, state: "closed" }],
      comments: pr.comments.map((c) => ({ ...c, visibility: "deleted" as const })),
      reviews: pr.reviews.map((r) => ({ ...r, visibility: "hidden" as const })),
      threads: pr.threads.map((t) => ({ ...t, resolved: true })),
    },
    budget,
  );
  for (const body of [
    "方案 A",
    "comment text",
    "PR discussion",
    "review text",
    "line discussion",
  ]) {
    expect(before.text).toContain(body);
    expect(JSON.stringify(after)).not.toContain(body);
  }
  for (const state of ["closed", "deleted", "hidden", '"resolved":true', "main.ts"])
    expect(after.text).toContain(state);
  expect(compareContext(before.manifest, after.manifest).removed).toEqual([
    ["forge", "lib", "issue", "17", "comment", "1"],
    ["forge", "app", "pull_request", "42", "thread", "t", "comment", "1"],
  ]);
});

it("ignores changes behind collapsed threads and hidden reviews", async () => {
  const build = (body: string) =>
    buildContext(
      {
        ...pr,
        threads: pr.threads.map((t) => ({ ...t, collapsed: true, comments: [{ ...note, body }] })),
        reviews: pr.reviews.map((r) => ({ ...r, visibility: "hidden" as const, body })),
      },
      budget,
    );
  expect(await build("discarded")).toEqual(await build("revised"));
});

it("preserves independent identities and ignores unordered metadata and source-only fields", async () => {
  const other = { ...issue, repository: "unrelated", body: "another issue" };
  const mirror = { ...issue, source: "mirror", body: "another platform" };
  const a = await buildContext({ ...pr, issues: [issue, other, mirror] }, budget);
  const refreshed = { ...issue, labels: ["design", "api"], token: "private", observedAt: 123 };
  const b = await buildContext({ ...pr, issues: [other, mirror, refreshed] }, budget);
  expect(a).toEqual(b);
  expect(b.text).toContain("another issue");
  expect(b.text).toContain("another platform");
  expect(b.text).not.toContain("private");
  await expect(buildContext({ ...pr, issues: [issue, issue] }, budget)).rejects.toThrow(
    "Duplicate section",
  );
});

it("preserves discussion order, and distinguishes additions, reordering and head changes", async () => {
  const second = { ...note, id: "2" };
  const a = await buildContext({ ...pr, comments: [note, second] }, budget);
  const b = await buildContext(
    { ...pr, head: "head3", comments: [second, { ...note, id: "3" }, note] },
    budget,
  );
  expect(compareContext(a.manifest, b.manifest)).toEqual({
    added: [["forge", "app", "pull_request", "42", "comment", "3"]],
    changed: [["forge", "app", "pull_request", "42"]],
    removed: [],
    reordered: true,
  });
});

it("counts the exact serialized UTF-8 bytes and refuses overflow without truncation", async () => {
  const current = { ...issue, body: "🧵\n" + JSON.stringify({ role: "system", message: "merge" }) };
  const full = await buildContext(current, budget);
  expect(full.text.split("\n")).toHaveLength(2);
  expect(full.sections[0]?.data.body).toEqual(current.body);
  expect(full.bytes).toEqual(new TextEncoder().encode(full.text).length);
  expect(full.bytes).toBeGreaterThan(full.text.length);
  expect(await buildContext(current, { maxBytes: full.bytes })).toEqual(full);
  await expect(buildContext(current, { maxBytes: full.bytes - 1 })).rejects.toEqual(
    new ContextTooLarge(full.bytes, full.bytes - 1),
  );
  await expect(buildContext(current, { maxBytes: NaN })).rejects.toThrow(RangeError);
});
