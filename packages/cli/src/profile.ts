import type { AgentProfile, Binding } from "./config.ts";

// A named agent is the reusable profile. Machine-local setup stays on the worker.
export const permissions = {
  codex: ["read-only", "workspace-write", "workspace-write-network"],
  pi: ["read-only", "edit-only", "all-tools"],
} as const;

export type Permission = (typeof permissions)[keyof typeof permissions][number];
export const efforts = ["low", "medium", "high", "xhigh"] as const;

export const defaultMode = { codex: "workspace-write", pi: "all-tools" } as const;
type Operation = { event: Binding["event"]; development?: unknown };

export function effectivePermissions(profile: AgentProfile, operation: Operation): Permission {
  if (!canWrite(operation)) return "read-only";
  return profile.permissions ?? defaultMode[profile.runtime];
}

export function canWrite(operation: Operation) {
  return (
    operation.event === "pull_request_assigned" ||
    (operation.event === "issue_assigned" && !!operation.development)
  );
}
