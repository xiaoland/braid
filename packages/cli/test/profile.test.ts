import { expect, it } from "vite-plus/test";
import type { AgentProfile } from "../src/config.ts";
import { runtimeSettings } from "../src/worker.ts";

const profile: AgentProfile = {
  name: "dev",
  runtime: "codex",
  model: "",
  instructions: "Develop.",
};
const develop = { event: "pull_request_assigned", head: "abc" } as const;
const review = { event: "review_requested", head: "abc" } as const;
const discussion = { event: "issue_assigned", head: "" } as const;

it("keeps old Codex profiles offline and limits network to opted-in development", () => {
  const settings = runtimeSettings({ agent: profile, intent: develop });
  expect(settings).toMatchObject({ writer: true, effort: "high", sandbox: "workspace-write" });
  expect(settings.config).toContain("network_access = false");
  const agent = { ...profile, effort: "medium", permissions: "workspace-write-network" } as const;
  const writable = runtimeSettings({ agent, intent: develop });
  expect(writable).toMatchObject({ writer: true, effort: "medium", sandbox: "workspace-write" });
  expect(writable.config).toContain("[sandbox_workspace_write]\nnetwork_access = true");
  for (const intent of [discussion, review]) {
    const limited = runtimeSettings({ agent, intent });
    expect(limited).toMatchObject({ writer: false, sandbox: "read-only" });
    expect(limited.config).toContain("network_access = false");
  }
  expect(
    runtimeSettings({ agent: { ...agent, permissions: "read-only" }, intent: develop }).writer,
  ).toBe(false);
});

it("restricts Pi tools independently of Codex settings", () => {
  const agent = { ...profile, runtime: "pi" } as const;
  expect(runtimeSettings({ agent, intent: develop }).disallowedTools).toBeUndefined();
  expect(
    runtimeSettings({ agent: { ...agent, permissions: "edit-only" }, intent: develop })
      .disallowedTools,
  ).toEqual(["bash"]);
  expect(
    runtimeSettings({ agent: { ...agent, permissions: "all-tools" }, intent: review })
      .disallowedTools,
  ).toEqual(["edit", "write", "bash"]);
  expect(runtimeSettings({ agent, intent: discussion }).disallowedTools).toContain("read");
});
