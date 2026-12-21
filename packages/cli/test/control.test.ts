import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { controlClient } from "../src/client.ts";
import { controlServer, host } from "../src/control.ts";

const token = "test-braid-configuration";
const agent = { name: "reviewer", runtime: "codex", instructions: "Check the patch." };
const route = { repository: "Example/api", event: "review_requested", target: "Example/Reviewers" };
const binding = { ...route, agent: "reviewer", allow: ["Planner"] };
const event = { ...route, actor: "planner" };
const initial = { version: 0, agents: [agent], bindings: [binding] };

async function start(file = ":memory:") {
  const server = controlServer(file, token);
  server.listen(0, host);
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("missing port");
  const url = "http://" + host + ":" + address.port;
  return {
    url,
    api: controlClient(url, token),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
it("requires an authenticated local client and rejects cross-origin requests", async ({
  onTestFinished,
}) => {
  const { api, url, close } = await start();
  onTestFinished(close);
  await expect(controlClient(url, "wrong").read()).rejects.toThrow("TOKEN");
  expect(
    (
      await fetch(url + "/api/config", {
        headers: { authorization: "Bearer " + token, origin: "https://example.org" },
      })
    ).status,
  ).toBe(403);
  for (const [body, status] of [
    ["{", 400],
    ["x".repeat(1024 * 1024 + 1), 413],
  ] as const) {
    const response = await fetch(url + "/api/config", {
      method: "PUT",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body,
    });
    expect(response.status).toBe(status);
  }
  expect(await api.read()).toEqual({ version: 0, agents: [], bindings: [] });
});
it("reuses one agent across repositories and keeps preview separate from saved state", async ({
  onTestFinished,
}) => {
  const { api, close } = await start();
  onTestFinished(close);
  const first = await api.apply(initial);
  const second = {
    ...first,
    bindings: [...first.bindings, { ...binding, repository: "example/web" }],
  };
  const input = { ...event, repository: "example/web" };
  expect(await api.preview(second, input)).toMatchObject({ matched: true, agent: "reviewer" });
  expect(await api.preview(await api.read(), input)).toMatchObject({ matched: false });
  const saved = await api.apply(second);
  expect(saved.agents).toHaveLength(1);
  expect(saved.bindings).toHaveLength(2);
  expect((await api.preview(saved, event)).matched).toBe(true);
  for (const change of [
    { actor: "guest" },
    { target: "someone" },
    { event: "issue_assigned" },
    { repository: "other/web" },
  ]) {
    expect((await api.preview(saved, { ...event, ...change })).matched).toBe(false);
  }
  const paused = await api.apply({ ...saved, bindings: [{ ...binding, enabled: false }] });
  expect(await api.preview(paused, event)).toMatchObject({
    matched: false,
    reason: expect.stringContaining("暂停"),
  });
});
it("rejects ambiguous, invalid or secret-bearing configuration before changing the version", async ({
  onTestFinished,
}) => {
  const { api, close } = await start();
  onTestFinished(close);
  for (const invalid of [
    { ...initial, agents: [agent, agent] },
    { ...initial, agents: [] },
    { ...initial, bindings: [binding, { ...binding, target: "example/reviewers" }] },
    { ...initial, bindings: [{ ...binding, event: "issue_assigned" }] },
    { ...initial, bindings: [{ ...binding, allow: [] }] },
    { ...initial, agents: [{ ...agent, apiKey: "should not persist" }] },
  ]) {
    await expect(api.apply(invalid)).rejects.toThrow();
  }
  expect((await api.read()).version).toBe(0);
});
it("accepts one concurrent writer and retains version history across restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "braid-control-"));
  const filename = join(dir, "test.sqlite");
  try {
    const first = await start(filename);
    try {
      const race = await Promise.allSettled([first.api.apply(initial), first.api.apply(initial)]);
      expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      await expect(first.api.apply(initial)).rejects.toThrow("重新读取");
      await first.api.apply({ ...initial, version: 1, bindings: [] });
    } finally {
      await first.close();
    }
    const next = await start(filename);
    try {
      expect((await next.api.read()).version).toBe(2);
      expect((await next.api.read(1)).bindings).toHaveLength(1);
      expect((await next.api.read(0)).agents).toEqual([]);
      await expect(next.api.read(3)).rejects.toThrow("不存在");
    } finally {
      await next.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("separates administrator and node credentials, including when claiming work", async ({
  onTestFinished,
}) => {
  const platform = {
    updated: async () => [],
    discover: async () => [],
    material: async () => ({ revision: "1", text: "test", gitToken: "" }),
    publish: async () => "",
    receipt: async () => null,
  };
  expect(() => controlServer(":memory:", token, { platform, workerToken: token })).toThrow("独立");
  const workerToken = "test-worker-secret";
  const server = controlServer(":memory:", token, { platform, workerToken });
  server.listen(0, host);
  await once(server, "listening");
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("missing port");
  const url = "http://" + host + ":" + address.port;
  const admin = controlClient(url, token),
    worker = controlClient(url, workerToken);
  const claim = { action: "claim", name: "one", runtimes: ["codex"] };
  await expect(worker.read()).rejects.toThrow("ADMIN");
  await expect(
    worker.request("POST", "/api/operate", { action: "drain", name: "one" }),
  ).rejects.toThrow("ADMIN");
  await expect(admin.request("POST", "/api/worker", claim)).rejects.toThrow("WORKER");
  expect(await worker.request("POST", "/api/worker", claim)).toBeNull();
  expect(await admin.request("GET", "/api/status")).toMatchObject({
    publish: false,
    workers: [{ name: "one" }],
  });
});

it("versions the named profile and previews effective permissions for each binding", async ({
  onTestFinished,
}) => {
  const { api, close } = await start();
  onTestFinished(close);
  const old = await api.apply(initial);
  const developer = { ...agent, permissions: "workspace-write-network", effort: "medium" };
  const develop = { ...binding, target: "bot", event: "issue_assigned", development: {} };
  const next = await api.apply({ ...old, agents: [developer], bindings: [binding, develop] });
  expect((await api.read()).agents[0]).toMatchObject(developer);
  expect(await api.read(old.version)).toEqual(old);
  expect(await api.preview(next, event)).toMatchObject({
    permissions: "read-only",
    effort: "medium",
  });
  expect(
    await api.preview(next, { ...event, event: develop.event, target: develop.target }),
  ).toMatchObject({
    permissions: "workspace-write-network",
    effort: "medium",
  });
  for (const invalid of [
    { ...developer, runtime: "pi" },
    { ...developer, permissions: "all-tools" },
    { ...developer, permissions: "danger-full-access" },
    { ...developer, effort: "typo" },
    { ...developer, sshConfig: "/home/other/.ssh/config" },
  ]) {
    await expect(api.apply({ ...next, agents: [invalid] })).rejects.toThrow();
  }
  expect(await api.read()).toEqual(next);
});
