import { efforts, permissions, defaultMode, type Permission } from "../src/profile.ts";
import type { AgentProfile, Binding, Configuration, EventInput } from "../src/config.ts";
import { controlClient } from "../src/client.ts";

const el = (id: string) => document.getElementById(id)!;
const field = (id: string) => el(id) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const form = (id: string) => el(id) as HTMLFormElement;
const value = (id: string) => field(id).value.trim();
const output = (id: string, message: string, error = false) => {
  el(id).textContent = message;
  el(id).classList.toggle("error", error);
};
let client: ReturnType<typeof controlClient>;
let state: Configuration;
let editing: Binding | undefined;
let editingAgent: AgentProfile | undefined;
let pending = false;
let revision = 0;
const labels = {
  issue_assigned: "Issue 讨论",
  pull_request_assigned: "PR 指派",
  review_requested: "PR 评审请求",
};

function report(error: unknown) {
  return error instanceof Error ? error.message : "操作失败。";
}
async function load(next?: Configuration) {
  if (pending) return;
  pending = true;
  try {
    const result = next ? await client.apply(next) : await client.read();
    // Keep a draft open when saving an unrelated definition or binding.
    if (next && editing) editing = result.bindings[next.bindings.indexOf(editing)] ?? editing;
    if (next && editingAgent)
      editingAgent = result.agents[next.agents.indexOf(editingAgent)] ?? editingAgent;
    state = result;
    field("token").value = "";
    el("login").hidden = true;
    el("console").hidden = false;
    output("status", next ? "配置已保存为 v" + state.version + "。" : "");
    if (!next) {
      resetBinding();
      resetAgent();
    }
    render();
    void refresh();
    return true;
  } catch (error) {
    output("status", report(error), true);
    return false;
  } finally {
    pending = false;
  }
}
function action(label: string, handler: () => void) {
  const button = document.createElement("button");
  button.textContent = label;
  button.onclick = handler;
  return button;
}
function row(title: string, detail: string, ...actions: HTMLButtonElement[]) {
  const item = document.createElement("div");
  item.className = "row";
  const text = document.createElement("div"),
    strong = document.createElement("strong"),
    small = document.createElement("small");
  strong.textContent = title;
  small.textContent = detail;
  text.append(strong, small);
  const buttons = document.createElement("div");
  buttons.className = "actions";
  buttons.append(...actions);
  item.append(text, buttons);
  return item;
}
function remove(title: string, candidate: Configuration) {
  if (confirm("确认删除" + title + "？配置将立即更新。")) void load(candidate);
}
function invalidate() {
  revision++;
  output("result", "");
}
function resetBinding() {
  form("binding").reset();
  el("development").hidden = true;
  editing = undefined;
  el("binding-title").textContent = "新增绑定";
  invalidate();
}
const permissionLabel: Record<Permission, string> = {
  "read-only": "只读",
  "workspace-write": "工作区写入",
  "workspace-write-network": "工作区写入并联网",
  "edit-only": "编辑文件，禁用 Bash",
  "all-tools": "全部工具",
};
field("effort").replaceChildren(...efforts.map((e) => new Option(e, e, e === "high")));
function permissionNote() {
  const note =
    value("runtime") === "pi"
      ? "Pi 仅限制工具，网络由节点控制。"
      : value("permissions") === "workspace-write-network"
        ? "开发时允许命令联网，依赖脚本也能访问网络。"
        : "命令默认离线。";
  el("permission-note").textContent = note + "评审和 Issue 讨论始终只读。";
}
function selectPermissions(mode?: Permission) {
  const runtime = value("runtime") as AgentProfile["runtime"];
  field("permissions").replaceChildren(
    ...permissions[runtime].map((p) => new Option(permissionLabel[p], p)),
  );
  field("permissions").value = mode ?? defaultMode[runtime];
  permissionNote();
}
field("runtime").onchange = () => selectPermissions("read-only");
field("permissions").onchange = permissionNote;
function resetAgent() {
  form("definition").reset();
  field("effort").value = "high";
  selectPermissions();
  editingAgent = undefined;
  field("name").disabled = false;
  el("agent-title").textContent = "新增 agent";
}
function editBinding(b: Binding) {
  editing = b;
  for (const key of ["repository", "event", "target", "agent"] as const) field(key).value = b[key];
  if (b.development) field("event").value = "develop";
  field("mention").value = b.mention ?? "";
  field("base-branch").value = b.development?.base ?? "";
  el("development").hidden = !b.development;
  field("allow").value = b.allow.join(", ");
  el("binding-title").textContent = b.enabled ? "修改绑定" : "修改绑定（已暂停）";
  field("repository").focus();
  invalidate();
}
function editAgent(agent: AgentProfile) {
  editingAgent = agent;
  for (const key of ["name", "runtime", "model", "instructions"] as const)
    field(key).value = agent[key];
  field("effort").value = agent.effort ?? "high";
  selectPermissions(agent.permissions);
  field("name").disabled = true;
  el("agent-title").textContent = "修改 " + agent.name;
  field("instructions").focus();
}
function render() {
  invalidate();
  el("version").textContent = "本机管理台 · 配置 v" + state.version;
  const agents = el("agents"),
    bindings = el("bindings");
  const previous = value("agent");
  const selector = field("agent");
  selector.replaceChildren(
    ...state.agents.map((a) => new Option(a.name + " · " + a.runtime, a.name)),
  );
  if (state.agents.some((a) => a.name === previous)) selector.value = previous;
  if (!state.agents.length) selector.append(new Option("请先在下方新增 agent", ""));
  (el("bind") as HTMLButtonElement).disabled = !state.agents.length;
  if (editing && !state.bindings.includes(editing)) resetBinding();
  if (editingAgent && !state.agents.includes(editingAgent)) resetAgent();
  bindings.replaceChildren(
    ...state.bindings.map((b) => {
      const others = state.bindings.filter((item) => item !== b);
      return row(
        b.repository +
          " · " +
          (b.development ? "Issue 开发 → " + (b.development.base || "默认分支") : labels[b.event]) +
          (b.enabled ? "" : "（已暂停）"),
        (b.mention ? "@" + b.mention + " · " : "") +
          b.target +
          " → " +
          b.agent +
          " · 允许发起 " +
          b.allow.join(", "),
        action("编辑", () => editBinding(b)),
        action(
          b.enabled ? "暂停" : "启用",
          () =>
            void load({
              ...state,
              bindings: state.bindings.map((item) =>
                item === b ? { ...b, enabled: !b.enabled } : item,
              ),
            }),
        ),
        action("删除", () => remove("绑定 " + b.repository, { ...state, bindings: others })),
      );
    }),
  );
  if (!state.bindings.length)
    bindings.append(
      row(
        "尚未绑定仓库",
        state.agents.length ? "在下方选择已有 agent。" : "先新增一个可复用的 agent。",
        action("新增 agent", () => {
          resetAgent();
          field("name").focus();
        }),
      ),
    );
  agents.replaceChildren(
    ...state.agents.map((a) => {
      const count = state.bindings.filter((b) => b.agent === a.name).length;
      return row(
        a.name,
        [
          a.runtime,
          a.model || "运行时默认模型",
          a.effort ?? "high",
          permissionLabel[a.permissions ?? defaultMode[a.runtime]],
          count + " 条绑定",
        ].join(" · "),
        action("编辑", () => editAgent(a)),
        action("删除", () =>
          remove(" agent " + a.name, {
            ...state,
            agents: state.agents.filter((item) => item !== a),
          }),
        ),
      );
    }),
  );
  if (!state.agents.length)
    agents.append(row("尚无 agent", "为多个仓库复用同一份角色说明和模型设置。"));
}
function candidate() {
  const binding: Binding = {
    repository: value("repository"),
    event: value("event") === "develop" ? "issue_assigned" : (value("event") as Binding["event"]),
    ...(value("event") === "develop"
      ? { development: value("base-branch") ? { base: value("base-branch") } : {} }
      : {}),
    target: value("target").replace(/^@/, ""),
    ...(value("mention") ? { mention: value("mention").replace(/^@/, "") } : {}),
    allow: value("allow")
      .split(/[,，]/)
      .map((s) => s.trim().replace(/^@/, ""))
      .filter(Boolean),
    agent: value("agent"),
    enabled: editing?.enabled ?? true,
  };
  const bindings = editing
    ? state.bindings.map((b) => (b === editing ? binding : b))
    : [...state.bindings, binding];
  const event: EventInput = {
    repository: binding.repository,
    event: binding.event,
    target: binding.target,
    actor: value("actor").replace(/^@/, ""),
  };
  return { config: { ...state, bindings }, event };
}
form("login").onsubmit = (e) => {
  e.preventDefault();
  client = controlClient("", value("token"));
  void load();
};
el("cancel-binding").onclick = resetBinding;
el("cancel-agent").onclick = resetAgent;
form("binding").oninput = invalidate;
field("event").onchange = () => {
  el("development").hidden = value("event") !== "develop";
};
field("actor").oninput = invalidate;
form("binding").onsubmit = async (e) => {
  e.preventDefault();
  if (await load(candidate().config)) resetBinding();
};
form("definition").onsubmit = async (e) => {
  e.preventDefault();
  const agent: AgentProfile = {
    name: value("name"),
    runtime: value("runtime") as AgentProfile["runtime"],
    model: value("model"),
    instructions: value("instructions"),
    effort: value("effort") as AgentProfile["effort"],
    permissions: value("permissions") as Permission,
  };
  const agents = editingAgent
    ? state.agents.map((a) => (a === editingAgent ? agent : a))
    : [...state.agents, agent];
  if (await load({ ...state, agents })) resetAgent();
};
el("preview").onclick = async () => {
  if (!form("binding").reportValidity()) return;
  if (!value("actor")) {
    field("actor").focus();
    output("result", "请填写模拟发起人。", true);
    return;
  }
  const current = ++revision;
  output("result", "正在检查…");
  try {
    const { config, event } = candidate();
    const result = await client.preview(config, event);
    if (current !== revision) return;
    if (result.matched)
      output(
        "result",
        "交给 " +
          result.agent +
          " · " +
          result.runtime +
          " · " +
          (result.model || "运行时默认模型") +
          " · " +
          result.effort +
          " · " +
          permissionLabel[result.permissions] +
          (result.development && result.permissions !== "read-only"
            ? " · 允许从 " + (result.development.base || "默认分支") + " 开发并创建 PR"
            : ""),
      );
    else output("result", "忽略请求。" + result.reason, true);
  } catch (error) {
    if (current === revision) output("result", report(error), true);
  }
};
el("reload").onclick = () => {
  if (confirm("重新读取服务配置？未保存的修改将被清空。")) void load();
};
el("export").onclick = () => {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(state, null, 2) + "\n"], { type: "application/json" }),
  );
  link.download = "braid-v" + state.version + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
const file = el("file") as HTMLInputElement;
el("import").onclick = () => file.click();
file.onchange = async () => {
  const selected = file.files?.[0];
  file.value = "";
  if (!selected) return;
  try {
    if (selected.size > 1024 * 1024) throw new Error("配置超过 1 MiB。");
    const config: Configuration = JSON.parse(await selected.text());
    if (config.version !== state.version)
      throw new Error("导入版本与当前版本不一致。请导出当前版本并合并修改。");
    if (
      confirm(
        "用 " +
          selected.name +
          " 中的 " +
          config.agents.length +
          " 个 agent 和 " +
          config.bindings.length +
          " 条绑定替换当前配置？",
      )
    ) {
      if (await load(config)) {
        resetBinding();
        resetAgent();
      }
    }
  } catch (error) {
    output("status", report(error), true);
  }
};

interface Status {
  github: boolean;
  publish: boolean;
  repositories: { repository: string; error: string }[];
  workers: { name: string; online: number; drain: number; runtimes: string }[];
  jobs: {
    id: number;
    item: string;
    event: Binding["event"];
    source: keyof typeof sources;
    actor: string | null;
    target: string | null;
    mention: string | null;
    commentLocation: keyof typeof commentLocations | null;
    agent: string;
    version: number;
    node: string | null;
    state: string;
    note: string;
    url: string | null;
    result: string | null;
    head: string;
    baseBranch: string | null;
    pull: number | null;
  }[];
}
const sources = {
  assignment: "直接指派",
  review_request: "原生评审请求",
  app_mention: "GitHub App 点名",
  assignment_follow_up: "指派后评论续办",
  unknown: "来源未知",
};
const commentLocations = { issue: "Issue 评论", pull_request: "PR 评论" };
const jobLabels = {
  issue_assigned: "Issue 讨论",
  pull_request_assigned: "PR 开发",
  review_requested: "PR 评审",
};
const states: Record<string, string> = {
  queued: "排队中",
  running: "执行中",
  stopping: "正在停止",
  stopped: "已停止",
  failed: "失败",
  blocked: "工作区待处理",
  stale: "已过期",
  publishing: "正在发布",
  completed: "已发布",
  uncertain: "待核对",
  preview: "仅预览",
};
async function operate(data: unknown) {
  try {
    output("notice", "正在处理…");
    await client.request("POST", "/api/operate", data);
    await refresh();
  } catch (error) {
    output("notice", report(error), true);
  }
}
async function refresh() {
  try {
    const data = await client.request<Status>("GET", "/api/status");
    output(
      "mode",
      data.github
        ? data.publish
          ? "已连接 GitHub · 允许发布。同步工作项可能立即启动任务。"
          : "已连接 GitHub · 仅执行和预览，不写回。"
        : "仅管理配置。启动服务时添加 --github 可接收任务。",
    );
    el("operations").hidden = !data.github;
    const errors = data.repositories
      .filter((r) => r.error)
      .map((r) => r.repository + " · " + r.error);
    output("notice", errors.join(" / "), !!errors.length);
    el("workers").replaceChildren(
      ...data.workers.map((w) =>
        row(
          w.name + " · " + (w.online ? "在线" : "离线"),
          w.runtimes + " · " + (w.drain ? "已暂停接单" : "可接单"),
          action(
            w.drain ? "恢复接单" : "排空",
            () => void operate({ action: w.drain ? "enable" : "drain", name: w.name }),
          ),
        ),
      ),
    );
    if (!data.workers.length)
      el("workers").append(row("尚无工作节点", "启动 braid worker 以接收任务。"));
    el("jobs").replaceChildren(
      ...data.jobs.map((j) => {
        const controls = [];
        if (j.state === "queued" || j.state === "running")
          controls.push(action("停止", () => void operate({ action: "stop", id: j.id })));
        if (j.state === "uncertain")
          controls.push(action("核对回执", () => void operate({ action: "check", id: j.id })));
        if (j.state === "uncertain")
          controls.push(
            action("关闭", () => {
              if (confirm("已经人工核对远端结果？关闭后不会重发。"))
                void operate({ action: "dismiss", id: j.id });
            }),
          );
        if (j.state === "failed")
          controls.push(action("重试", () => void operate({ action: "retry", id: j.id })));
        if (j.state === "blocked")
          controls.push(
            action("解除阻塞", () => {
              if (confirm("已经确认旧进程退出，且相关工作区已保全？"))
                void operate({ action: "release", id: j.id });
            }),
          );
        if (j.url)
          controls.push(
            action("查看写回", () => {
              if (j.url?.startsWith("https://github.com/"))
                window.open(j.url, "_blank", "noopener,noreferrer");
            }),
          );
        const item = row(
          "#" + j.id + " · " + j.item + " · " + (states[j.state] ?? j.state),
          [
            j.baseBranch
              ? "Issue 开发 · " + (j.pull ? "PR #" + j.pull : j.baseBranch)
              : jobLabels[j.event],
            (sources[j.source] ?? sources.unknown) + (j.mention ? " @" + j.mention : ""),
            j.commentLocation && commentLocations[j.commentLocation],
            j.actor && "发起人 @" + j.actor,
            j.target && "目标 @" + j.target,
            j.agent,
            "v" + j.version,
            j.node,
            j.head.slice(0, 8),
            j.note,
          ]
            .filter(Boolean)
            .join(" · "),
          ...controls,
        );
        if (j.result) {
          const details = document.createElement("details"),
            summary = document.createElement("summary"),
            body = document.createElement("pre");
          summary.textContent = "执行结果";
          body.textContent = j.result;
          details.append(summary, body);
          item.firstElementChild!.append(details);
        }
        return item;
      }),
    );
    if (!data.jobs.length)
      el("jobs").append(
        row("暂无任务", "等待新的指派、评审请求或 App 点名，或手动同步已有工作项。"),
      );
  } catch (error) {
    output("notice", report(error), true);
  }
}
el("refresh").onclick = () => void refresh();
form("sync").onsubmit = (e) => {
  e.preventDefault();
  void operate({ action: "sync", item: value("item") });
};
