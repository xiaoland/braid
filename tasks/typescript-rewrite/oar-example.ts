import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { promptAndWait } from "@botiverse/oar/observe";
import {
  buildContext,
  compareContext,
  ContextTooLarge,
  type Issue,
  type PullRequest,
} from "@braid/context";

const issue: Issue = {
  kind: "issue",
  id: "17",
  source: "offline",
  repository: "design",
  title: "Import",
  author: null,
  labels: [],
  assignees: [],
  state: "open",
  body: "Plan A",
  comments: [],
};
const pr: PullRequest = {
  ...issue,
  repository: "api",
  kind: "pull_request",
  id: "42",
  title: "Import",
  body: "Implementation",
  base: "base1",
  head: "head2",
  issues: [issue],
  reviews: [],
  threads: [],
  comments: [{ id: "unavailable", author: null, visibility: "hidden", body: "hidden sentinel" }],
};
const seen: string[] = [];
const workspace = mkdtempSync(resolve("work", "session-"));
const runtime = scriptedRuntime({
  turn({ input, options, say }) {
    assert.equal(options.resume, undefined);
    const file = resolve(options.cwd, "draft.txt");
    if (seen.length === 0) writeFileSync(file, "local-only edit");
    else assert.equal(readFileSync(file, "utf8"), "local-only edit");
    seen.push(input);
    if (input.includes("fail sentinel")) throw new Error("scripted failure");
    say("review response");
  },
});
const installed = await runtime.installation?.();
if (installed?.kind !== "available") throw new Error("Unavailable runtime");
const available = installed;
const ids = new Set<string>();
async function run(snapshot: PullRequest, maxBytes = 4096) {
  const context = await buildContext(snapshot, { maxBytes });
  const session = await runtime.session(available, { cwd: workspace });
  try {
    ids.add(session.id);
    const result = await promptAndWait(session, context.text);
    if (result.kind !== "ended") throw new Error(result.kind);
    return { context, outcome: result.outcome.kind, text: result.text };
  } finally {
    await session.dispose();
  }
}
const a = await run(pr);
const b = await run({ ...pr, issues: [{ ...issue, body: "Plan B" }] });
assert.equal(a.outcome, "completed");
assert.equal(b.outcome, "completed");
assert.equal(b.text, "review response");
assert.deepEqual(compareContext(a.context.manifest, b.context.manifest).changed, [
  ["offline", "design", "issue", "17"],
]);
assert.match(seen[0]!, /Plan A/);
assert.match(seen[1]!, /Plan B/);
assert.doesNotMatch(seen[1]!, /Plan A/);
await assert.rejects(run(pr, 1), ContextTooLarge);
assert.equal(ids.size, 2);
const failure = await run({ ...pr, body: "fail sentinel" });
assert.equal(failure.outcome, "failed");
assert.equal(seen.length, 3);
assert.equal(ids.size, 3);
assert.doesNotMatch(seen.join(""), /hidden sentinel/);
console.log(
  "SDK consumer via tarball + OAR scripted runtime",
  a.outcome,
  b.outcome,
  failure.outcome,
  ids.size,
  "sessions; overflow before open; shared draft intact",
);
