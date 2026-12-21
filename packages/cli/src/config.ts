import { z } from "zod";
import { efforts, permissions, effectivePermissions } from "./profile.ts";

const name = z.string().regex(/^[a-zA-Z0-9][\w.-]{0,63}$/, "请使用字母或数字开头的 agent 名称");
const login = z
  .string()
  .regex(/^[\w-]+(?:\[bot\])?$/, "请填写 GitHub 登录名，不含 @")
  .toLowerCase();
const events = z.enum(["review_requested", "issue_assigned", "pull_request_assigned"]);
const route = z.strictObject({
  repository: z
    .string()
    .regex(/^[\w-]+\/[\w.-]+$/, "请填写 owner/repo")
    .refine((repo) => !repo.endsWith("/.") && !repo.endsWith("/.."), "仓库名无效")
    .toLowerCase(),
  event: events,
  target: z
    .string()
    .regex(/^[\w-]+(?:\/[\w.-]+|\[bot\])?$/, "请填写用户名或组织/团队，不含 @")
    .toLowerCase(),
});
const agentProfile = z
  .strictObject({
    name,
    runtime: z.enum(["codex", "pi"]),
    model: z.string().trim().max(128).default(""),
    instructions: z.string().trim().min(1, "请填写角色说明").max(32768),
    effort: z.enum(efforts).optional(),
    permissions: z.enum([...permissions.codex, ...permissions.pi]).optional(),
  })
  .refine((a) => !a.permissions || permissions[a.runtime].some((mode) => mode === a.permissions), {
    message: "运行权限不适用于这个运行时。",
    path: ["permissions"],
  });
const binding = route.extend({
  agent: name,
  mention: z
    .string()
    .regex(/^[\w-]+$/, "请填写点名用的短名，不含 @")
    .toLowerCase()
    .optional(),
  allow: z.array(login).min(1, "请至少允许一名发起人"),
  enabled: z.boolean().default(true),
  development: z
    .strictObject({
      base: z
        .string()
        .trim()
        .min(1)
        .max(240)
        .regex(/^[\p{L}\p{N}_][\p{L}\p{N}._/-]*$/u, "请填写分支短名")
        .refine(
          (s) =>
            !s.includes("..") &&
            !s.startsWith("refs/") &&
            s
              .split("/")
              .every((p) => p && !p.startsWith(".") && !p.endsWith(".") && !p.endsWith(".lock")),
          "无效的基线分支",
        )
        .optional(),
    })
    .optional(),
});
export const event = route.extend({ actor: login });
export type EventInput = z.infer<typeof event>;
export type AgentProfile = z.infer<typeof agentProfile>;
export type Binding = z.infer<typeof binding>;

function key(r: z.infer<typeof route>) {
  return [r.repository, r.event, r.target].join(" · ");
}
export const configuration = z
  .strictObject({
    version: z.int().nonnegative(),
    agents: z.array(agentProfile),
    bindings: z.array(binding),
  })
  .superRefine(({ agents, bindings }, ctx) => {
    const names = new Set<string>();
    for (const a of agents) {
      if (names.has(a.name)) ctx.addIssue({ code: "custom", message: "agent 名称重复，" + a.name });
      names.add(a.name);
    }
    const seen = new Map<string, string>();
    const mentions = new Set<string>();
    for (const b of bindings) {
      if (b.mention) {
        if (!b.target.endsWith("[bot]"))
          ctx.addIssue({
            code: "custom",
            message: "点名只用于 GitHub App，请填写带 [bot] 的目标账号。",
          });
        const address = [
          b.repository,
          b.event === "issue_assigned" ? "Issue" : "PR",
          b.mention,
        ].join(" · ");
        if (mentions.has(address))
          ctx.addIssue({
            code: "custom",
            message: "同一条评论只能触发一个角色，请区分点名，" + address,
          });
        mentions.add(address);
      }
      if (b.development && b.event !== "issue_assigned")
        ctx.addIssue({ code: "custom", message: "仅 Issue 指派可启用开发权限。" });
      if (!names.has(b.agent))
        ctx.addIssue({ code: "custom", message: "找不到 agent，请先定义 " + b.agent });
      if (b.event !== "review_requested" && b.target.includes("/"))
        ctx.addIssue({ code: "custom", message: "Issue 和 PR 只能指派给用户。" });
      const previous = seen.get(key(b));
      if (previous)
        ctx.addIssue({
          code: "custom",
          message: "绑定冲突，" + key(b) + " 已分配给 " + previous + "。请修改原绑定。",
        });
      seen.set(key(b), b.agent);
    }
  });
export type Configuration = z.infer<typeof configuration>;
export const preview = z.strictObject({ config: configuration, event });

export function resolveEvent(config: Configuration, input: EventInput) {
  const binding = config.bindings.find((b) => key(b) === key(input));
  if (!binding) return { matched: false, reason: "没有匹配这个仓库、事件和目标的绑定。" } as const;
  if (!binding.enabled) return { matched: false, reason: "该绑定已暂停。" } as const;
  if (!binding.allow.includes(input.actor))
    return { matched: false, reason: "发起人不在允许名单内。" } as const;
  const agent = config.agents.find((a) => a.name === binding.agent)!;
  return {
    matched: true,
    agent: agent.name,
    runtime: agent.runtime,
    model: agent.model,
    effort: agent.effort ?? "high",
    permissions: effectivePermissions(agent, binding),
    ...(binding.mention ? { mention: binding.mention } : {}),
    ...(binding.development ? { development: binding.development } : {}),
  } as const;
}
