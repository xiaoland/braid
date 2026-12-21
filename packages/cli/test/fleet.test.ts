import { DatabaseSync } from "node:sqlite";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vite-plus/test";
import { configuration } from "../src/config.ts";
import { fleet, type Work } from "../src/fleet.ts";
import {
  fileChange,
  githubApp,
  GitHubRejected,
  writePermission,
  permissions,
  type Outcome,
  type Platform,
} from "../src/platform.ts";
import type { Intent } from "../src/source.ts";

function fixture(event: Intent["event"] = "review_requested", publish = true) {
  const db = new DatabaseSync(":memory:");
  const route = { repository: "demo/api", target: "reviewer", event };
  const config = configuration.parse({
    version: 1,
    agents: [{ name: "one", runtime: "codex", instructions: "check" }],
    bindings: [
      {
        ...route,
        agent: "one",
        allow: ["alice"],
        ...(event === "issue_assigned" ? { development: {} } : {}),
      },
    ],
  });
  const intent: Intent = {
    ...route,
    createdAt: new Date().toISOString(),
    actor: "alice",
    actorId: "alice1",
    targetId: "reviewer1",
    repositoryId: "repo1",
    eventId: "intent1",
    assignment: "assignment1",
    itemId: "pr1",
    number: 7,
    base: "base",
    head: "head",
    branch: event === "issue_assigned" ? "braid/issue-7" : "feature",
    ...(event === "issue_assigned"
      ? { development: { configuredBase: null, baseBranch: "main", title: "Demo issue" } }
      : {}),
  };
  const platform = {
    updated: vi.fn<Platform["updated"]>(async () => [7]),
    discover: vi.fn<Platform["discover"]>(async () => [intent]),
    material: vi.fn<Platform["material"]>(async () => ({
      text: "data",
      gitToken: "secret",
      revision: "revision",
    })),
    publish: vi.fn<Platform["publish"]>(async () => "https://github.com/demo/api/pull/7"),
    receipt: vi.fn<Platform["receipt"]>(async () => null),
  };
  function start() {
    return fleet(db, () => config, platform, publish);
  }
  const queue = start();
  const sync = () => queue.sync(route.repository, 7);
  const claim = (name = "first") =>
    queue.worker({ action: "claim", name, runtimes: ["codex"] }) as Promise<Work | null>;
  const finish = ({ id, lease }: Work, files: Outcome["files"] = []) =>
    queue.worker({ action: "finish", id, lease, result: { text: "done", files } });
  const job = () => queue.status().jobs[0]!;
  return { queue, intent, db, config, platform, start, sync, claim, finish, job };
}

it("reports the stored task source independently of the bound operation", async () => {
  for (const [event, source, mention] of [
    ["issue_assigned", "assignment", null],
    ["pull_request_assigned", "assignment", null],
    ["issue_assigned", "assignment_follow_up", null],
    ["review_requested", "review_request", null],
    ["issue_assigned", "app_mention", "braid"],
    ["pull_request_assigned", "app_mention", "braid"],
    ["review_requested", "app_mention", "braid-review"],
  ] as const) {
    const { claim, config, db, finish, intent, start, sync } = fixture(event);
    try {
      if (mention) {
        Object.assign(config.bindings[0]!, { target: "braid[bot]", mention });
        Object.assign(intent, {
          target: "braid[bot]",
          targetId: "braid[bot]",
          mention,
          assignment: "",
        });
      }
      if (source === "assignment") intent.eventId = intent.assignment;
      expect(await sync()).toEqual({ added: 1 });
      await finish((await claim())!);
      config.bindings.length = 0;
      expect(start().status().jobs).toEqual([
        {
          id: 1,
          version: 1,
          item: "demo/api#7",
          event,
          source,
          actor: "alice",
          target: intent.target,
          mention,
          commentLocation: source === "assignment_follow_up" ? "issue" : null,
          head: "head",
          agent: "one",
          baseBranch: event === "issue_assigned" ? "main" : null,
          pull: null,
          state: "completed",
          node: "first",
          attempt: 1,
          note: "",
          result: "done",
          url: "https://github.com/demo/api/pull/7",
        },
      ]);
    } finally {
      db.close();
    }
  }
});

it("reports where the follow-up comment was posted even when the Issue has a linked PR", async () => {
  for (const [event, replyOnPull, commentLocation] of [
    ["issue_assigned", undefined, "issue"],
    ["issue_assigned", true, "pull_request"],
    ["pull_request_assigned", undefined, "pull_request"],
  ] as const) {
    const { db, intent, queue, sync } = fixture(event);
    try {
      if (intent.development) {
        intent.development.pull = { number: 18, id: "linked-pr" };
        if (replyOnPull) intent.development.replyOnPull = replyOnPull;
      }
      await sync();
      expect(queue.status().jobs).toMatchObject([
        {
          event,
          source: "assignment_follow_up",
          commentLocation,
          pull: intent.development ? 18 : null,
        },
      ]);
    } finally {
      db.close();
    }
  }
});

it("keeps historical results visible when the job has incomplete source metadata", async () => {
  for (const event of ["issue_assigned", "review_requested"] as const) {
    const { db, sync, claim, finish, job, start } = fixture(event);
    try {
      await sync();
      await finish((await claim())!);
      db.exec("UPDATE jobs SET plan=json_set(plan,'$.intent.assignment','')");
      expect(job().source).toBe("unknown");
      db.exec(
        "UPDATE jobs SET plan=json_remove(plan,'$.intent.actor','$.intent.assignment','$.intent.eventId')",
      );
      expect(start().status().jobs).toMatchObject([
        {
          item: "demo/api#7",
          event,
          source: "unknown",
          actor: null,
          target: "reviewer",
          mention: null,
          commentLocation: null,
          state: "completed",
          result: "done",
          url: "https://github.com/demo/api/pull/7",
        },
      ]);
    } finally {
      db.close();
    }
  }
});

it("does not promote preview work to a real write across a restart or retry", async () => {
  for (const failed of [false, true]) {
    const { db, config, sync, claim, platform, queue, job, intent } = fixture(
      "issue_assigned",
      false,
    );
    await sync();
    if (failed) {
      const { id, lease } = (await claim())!;
      await queue.worker({ action: "fail", id, lease, error: "offline" });
    }
    const live = fleet(db, () => config, platform, true);
    if (failed) await live.operate({ action: "retry", id: 1 });
    async function run() {
      const { id, lease } = (await live.worker({
        action: "claim",
        name: "first",
        runtimes: ["codex"],
      })) as Work;
      await live.worker({
        action: "finish",
        id,
        lease,
        result: { text: "done", files: [{ kind: "write", path: "result.txt", contents: "YQ==" }] },
      });
    }
    await run();
    expect(platform.publish).not.toHaveBeenCalled();
    expect(job().state).toBe("preview");
    intent.eventId = "fresh-assignment";
    await live.sync(intent.repository, intent.number);
    await run();
    expect(platform.publish).toHaveBeenCalledOnce();
    db.close();
  }
});

it("keeps processing the repository when a different item's binding is broken", async () => {
  const { db, queue, platform, intent, job } = fixture();
  platform.updated.mockResolvedValue([6, 7]);
  platform.discover.mockImplementation(async (_, number) => {
    if (number === 6) throw new Error("基线不存在");
    return [intent];
  });
  const before = queue.status().repositories[0]!.since;
  await queue.scan();
  expect(job()).toMatchObject({ item: "demo/api#7", state: "queued" });
  expect(queue.status().repositories[0]).toMatchObject({
    error: expect.stringContaining("#6"),
    since: before,
  });
  platform.discover.mockImplementation(async (_, number) => (number === 6 ? [] : [intent]));
  await queue.scan();
  expect(queue.status().repositories[0]!.error).toBe("");
  expect(queue.status().jobs).toHaveLength(1);
  db.close();
});

it("requests PR rights for PR comments and distinguishes a rejected write from a lost reply", async () => {
  expect(permissions("open_pull")).toEqual({ contents: "read", pull_requests: "write" });
  expect(permissions("checkout")).toEqual({ contents: "read" });
  expect(permissions("pull_requests")).toEqual({ pull_requests: "write" });
  expect(writePermission({ event: "pull_request_assigned" }, false)).toBe("pull_requests");
  expect(writePermission({ event: "review_requested" }, false)).toBe("pull_requests");
  expect(writePermission({ event: "issue_assigned" }, false)).toBe("issues");
  expect(writePermission({ event: "pull_request_assigned" }, true)).toBe("contents");
  expect(() => writePermission({ event: "review_requested" }, true)).toThrow();
  const development = { baseBranch: "main", configuredBase: null, title: "Title" };
  expect(writePermission({ event: "issue_assigned", development }, true)).toBe("contents");
  expect(
    writePermission(
      { event: "issue_assigned", development: { ...development, replyOnPull: true } },
      false,
    ),
  ).toBe("pull_requests");
  expect(() => writePermission({ event: "issue_assigned" }, true)).toThrow();
  const { db, sync, claim, finish, platform, job } = fixture("pull_request_assigned");
  platform.publish.mockRejectedValueOnce(
    new GitHubRejected(403, "/repos/demo/api/issues/7/comments"),
  );
  await sync();
  await finish((await claim())!);
  expect(job()).toMatchObject({
    state: "failed",
    note: "GitHub HTTP 403 · /repos/demo/api/issues/7/comments",
  });
  db.close();
});
it("persists the scan cursor, deduplicates repeated delivery and fences competing claims and results", async () => {
  const { queue, start, platform, job, claim, finish, db } = fixture();
  await queue.scan();
  await start().scan();
  expect(queue.status().jobs).toHaveLength(1);
  const [first, second] = await Promise.all([claim(), claim("second")]);
  expect(first).toBeTruthy();
  expect(second).toBeNull();
  expect(JSON.stringify(queue.status())).not.toContain(first!.lease);
  expect(JSON.stringify(queue.status())).not.toContain("secret");
  await Promise.all([finish(first!), finish(first!)]);
  expect(platform.publish).toHaveBeenCalledTimes(1);
  expect(job().state).toBe("completed");
  db.close();
});
it("reschedules an expired read lease, ignores late completion and keeps drained nodes idle", async () => {
  const { db, queue, sync, claim, finish, job } = fixture();
  await sync();
  const first = (await claim())!;
  await queue.operate({ action: "drain", name: "first" });
  db.exec("UPDATE jobs SET until_ms=0");
  expect(await claim()).toBeNull();
  const second = (await claim("second"))!;
  expect(second.lease).not.toBe(first.lease);
  expect(await finish(first)).toBe(false);
  expect(job().attempt).toBe(2);
  expect(await finish(second)).toBe(true);
  db.close();
});
it("keeps writers blocked after losing a node, including across restart and a new assignment", async () => {
  const { db, queue, start, sync, claim, finish, intent } = fixture("pull_request_assigned");
  await sync();
  const first = (await claim())!;
  db.exec("UPDATE jobs SET until_ms=0");
  expect(start().status().jobs[0]?.state).toBe("blocked");
  intent.eventId = "again";
  await sync();
  expect(await claim("other")).toBeNull();
  await queue.operate({ action: "release", id: first.id });
  expect((await claim("other"))?.id).not.toBe(first.id);
  expect(await finish(first)).toBe(false);
  db.close();
});
it("revokes running work on stop or configuration change and waits for worker acknowledgement", async () => {
  for (const action of ["stop", "pause"]) {
    const { queue, config, claim, job, finish, sync, platform, db } = fixture();
    await sync();
    const active = (await claim())!;
    if (action === "stop") await queue.operate({ action: "stop", id: active.id });
    else {
      config.bindings[0]!.enabled = false;
      queue.configure();
    }
    expect(job().state).toBe("stopping");
    expect(await queue.worker({ action: "heartbeat", id: active.id, lease: active.lease })).toBe(
      false,
    );
    expect(await finish(active)).toBe(false);
    expect(job().state).toBe("stopped");
    expect(platform.publish).not.toHaveBeenCalled();
    db.close();
  }
});
it("rechecks active intent, pinned code, publisher identity and context before writing", async () => {
  for (const change of [
    "head",
    "actorId",
    "targetId",
    "assignment",
    "eventId",
    "repositoryId",
    "itemId",
    "context",
    "removed",
  ] as const) {
    const { db, intent, platform, job, sync, claim, finish } = fixture();
    await sync();
    const work = (await claim())!;
    if (change === "context")
      vi.mocked(platform.material).mockResolvedValue({
        revision: "edited",
        text: "edited",
        gitToken: "",
      });
    else if (change === "removed") vi.mocked(platform.discover).mockResolvedValue([]);
    else intent[change] += "new";
    expect(await finish(work)).toBe(false);
    expect(job().state).toBe("stale");
    expect(platform.publish).not.toHaveBeenCalled();
    db.close();
  }
});
it("holds uncertain writes across restart and verifies the original receipt without replay", async () => {
  const { db, platform, job, sync, claim, finish, start } = fixture();
  vi.mocked(platform.publish).mockRejectedValue(new Error("timeout"));
  await sync();
  const work = (await claim())!;
  await finish(work);
  expect(job().state).toBe("uncertain");
  const resumed = start();
  await resumed.operate({ action: "check", id: work.id });
  expect(job().state).toBe("uncertain");
  vi.mocked(platform.receipt).mockResolvedValue("https://github.com/demo/api/pull/7");
  await resumed.operate({ action: "check", id: work.id });
  expect(job().state).toBe("completed");
  expect(vi.mocked(platform.receipt).mock.calls[0]![1]).toEqual(
    vi.mocked(platform.publish).mock.calls[0]![1],
  );
  expect(platform.publish).toHaveBeenCalledTimes(1);
  db.close();
});

it("reports the failed Issue publication stage and confirmed writes without exposing raw errors", async ({
  onTestFinished,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "braid-publish-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const keyFile = join(dir, "test.pem");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  writeFileSync(keyFile, privateKey.export({ format: "pem", type: "pkcs8" }));

  const ref = "/repos/demo/api/git/refs";
  const graphql = "/graphql";
  const pulls = "/repos/demo/api/pulls";
  const branch = "braid/issue-7";
  const cases = [
    ["access", 403, [], "failed", "获取写入凭据", "本轮未发出写入请求", "安装和授权"],
    [ref, 422, [ref], "failed", "创建分支", "本轮未确认任何写入", "远端分支 " + branch],
    [ref, "network", [ref], "uncertain", "创建分支", "本轮未确认任何写入", "远端分支 " + branch],
    [
      graphql,
      "body",
      [ref, graphql],
      "uncertain",
      "创建提交",
      "已确认创建分支 " + branch,
      "提交记录",
    ],
    [pulls, 422, [ref, graphql, pulls], "uncertain", "创建 PR", "并写入提交", "指向 main 的 PR"],
    [
      pulls,
      "network",
      [ref, graphql, pulls],
      "uncertain",
      "创建 PR",
      "并写入提交",
      "指向 main 的 PR",
    ],
    [pulls, 503, [ref, graphql, pulls], "uncertain", "创建 PR", "并写入提交", "指向 main 的 PR"],
    [pulls, "body", [ref, graphql, pulls], "uncertain", "创建 PR", "并写入提交", "指向 main 的 PR"],
  ] as const;

  for (const [path, failure, writes, state, stage, confirmed, target] of cases) {
    const attempts: string[] = [];
    const grants: unknown[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const endpoint = new URL(url).pathname;
      if (endpoint === "/repos/demo/api/installation")
        return Response.json({ id: 7, app_slug: "braid" });
      if (endpoint === "/app/installations/7/access_tokens") {
        if (typeof init.body !== "string") throw new Error("expected a JSON request");
        grants.push(JSON.parse(init.body).permissions);
        if (path === "access") return new Response("private-response", { status: 403 });
        return Response.json({ token: "private-token", expires_at: "2099-01-01" });
      }
      attempts.push(endpoint);
      if (endpoint === path) {
        if (failure === "network") throw new Error("private-network-error");
        if (failure === "body") {
          return Response.json({ errors: [{ message: "private-response" }] });
        }
        return new Response("private-response", { status: failure });
      }
      if (endpoint === ref) return Response.json({}, { status: 201 });
      if (endpoint === graphql) {
        const url = "https://github.com/demo/api/commit/123";
        return Response.json({ data: { createCommitOnBranch: { commit: { url } } } });
      }
      throw new Error("Unexpected endpoint " + endpoint);
    });
    const { db, platform, sync, claim, finish, start, job } = fixture("issue_assigned");
    onTestFinished(() => db.close());
    const app = githubApp("123", keyFile);
    platform.publish.mockImplementation((...args) => app.publish(...args));
    await sync();
    const work = (await claim())!;
    await finish(work, [{ kind: "delete", path: "old.txt" }]);

    const rejected = failure === 403 || failure === 422;
    const status = typeof failure === "number" ? "（HTTP " + failure + "）" : "";
    const note = String(job().note);
    expect(job().state).toBe(state);
    expect(note).toContain(
      "写回阶段「" + stage + "」，" + (rejected ? "GitHub 拒绝请求" : "结果未知") + status,
    );
    expect(note).toContain(confirmed);
    expect(note).toContain(target);
    expect(note).not.toMatch(/private-|done/);
    const resumed = start();
    expect(resumed.status().jobs[0]).toMatchObject({ state, note });
    if (state === "uncertain") {
      expect(note).toContain("禁止直接重发");
      await resumed.operate({ action: "retry", id: work.id });
      expect(job().state).toBe("uncertain");
    }
    expect(platform.publish).toHaveBeenCalledTimes(1);
    expect(attempts).toEqual(writes);
    expect(grants).toEqual(
      path === "access"
        ? [{ contents: "write" }]
        : [{ contents: "write" }, { contents: "read", pull_requests: "write" }],
    );
  }
});

it("only previews by default and rejects writable proposals for reviews", async () => {
  const { db, queue, sync, claim, finish, platform, job, intent } = fixture(
    "review_requested",
    false,
  );
  await sync();
  await finish((await claim())!);
  expect(job().state).toBe("preview");
  intent.eventId = "second";
  await sync();
  const { id, lease } = (await claim())!;
  expect(
    await queue.worker({
      action: "finish",
      id,
      lease,
      result: { text: "test", files: [{ kind: "delete", path: "foo" }] },
    }),
  ).toBe(false);
  expect(job().state).toBe("failed");
  expect(platform.publish).not.toHaveBeenCalled();
  db.close();
});
it("rejects paths outside the working directory, Git metadata and workflow files", () => {
  for (const path of [
    "/etc/passwd",
    "a/../b",
    "a/.git/config",
    ".GitHub/workflows/x.yml",
    "a\\b",
    "a\0b",
  ]) {
    expect(fileChange.safeParse({ kind: "delete", path }).success).toBe(false);
  }
});

it("does not wake an old assignment after unrelated updates, but allows explicit sync", async () => {
  const { db, intent, queue, sync, claim, finish, job } = fixture();
  intent.createdAt = "2001-01-01T00:00:00Z";
  await queue.scan();
  expect(queue.status().jobs).toHaveLength(0);
  await sync();
  const first = (await claim())!;
  await queue.worker({ action: "fail", id: first.id, lease: first.lease, error: "offline" });
  await queue.operate({ action: "retry", id: first.id });
  expect(await finish(first)).toBe(false);
  await finish((await claim())!);
  expect(job().attempt).toBe(2);
  await queue.operate({ action: "retry", id: first.id });
  expect(job().state).toBe("completed");
  db.close();
});

it("fences issue development as a writer and revokes grants when the configured base changes", async () => {
  const { config, intent, sync, claim, queue, db, job, platform } = fixture("issue_assigned");
  config.bindings[0]!.development = { base: "develop" };
  intent.development = { baseBranch: "develop", configuredBase: "develop", title: "feature" };
  intent.branch = "braid/issue-7";
  await sync();
  const writer = (await claim())!;
  config.bindings[0]!.development = {};
  queue.configure();
  expect(job().state).toBe("stopping");
  await queue.worker({
    action: "finish",
    id: writer.id,
    lease: writer.lease,
    result: { text: "proposal", files: [{ kind: "delete", path: "old.txt" }] },
  });
  expect(platform.publish).not.toHaveBeenCalled();
  expect(job().state).toBe("stopped");
  intent.development = { baseBranch: "main", configuredBase: null, title: "feature" };
  intent.eventId = "new-assignment";
  await sync();
  const second = (await claim())!;
  expect(second.intent.development?.baseBranch).toBe("main");
  db.exec("UPDATE jobs SET until_ms=0");
  expect(await claim("new-worker")).toBeNull();
  expect(job().state).toBe("blocked");
  db.close();
});

it("revokes a running lease when the profile loses network access", async () => {
  const { config, claim, sync, queue, finish, db, platform } = fixture("issue_assigned");
  config.agents[0]!.permissions = "workspace-write-network";
  await sync();
  const active = (await claim())!;
  expect(active.agent.permissions).toBe("workspace-write-network");
  config.agents[0]!.permissions = "workspace-write";
  queue.configure();
  expect(await finish(active)).toBe(false);
  expect(platform.publish).not.toHaveBeenCalled();
  db.close();
});

it("rejects worker file changes for a read-only profile on a development binding", async () => {
  const { config, claim, sync, finish, db, platform, job } = fixture("issue_assigned");
  config.agents[0]!.permissions = "read-only";
  await sync();
  const active = (await claim())!;
  expect(await finish(active, [{ kind: "delete", path: "example.ts" }])).toBe(false);
  expect(job().state).toBe("failed");
  expect(platform.publish).not.toHaveBeenCalled();
  db.close();
});
