import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { target } from "./github.ts";
import { z } from "zod";
import { resolveEvent, type Configuration, type AgentProfile } from "./config.ts";
import { effectivePermissions } from "./profile.ts";
import { identity, type Intent } from "./source.ts";
import {
  GitHubRejected,
  IssuePublishError,
  outcome,
  type Platform,
  type Material,
} from "./platform.ts";

const name = z.string().regex(/^[a-zA-Z0-9][\w.-]{0,63}$/);
const lease = z.strictObject({ id: z.int(), lease: z.uuid() });
export const workerRequest = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("claim"),
    name,
    runtimes: z.array(z.enum(["codex", "pi"])).min(1),
  }),
  lease.extend({ action: z.literal("heartbeat") }),
  lease.extend({ action: z.literal("finish"), result: outcome }),
  lease.extend({ action: z.literal("fail"), error: z.string().max(1024) }),
]);
export const operation = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.enum(["stop", "check", "release", "retry", "dismiss"]),
    id: z.int().positive(),
  }),
  z.strictObject({ action: z.enum(["drain", "enable"]), name }),
  z.strictObject({ action: z.literal("sync"), item: z.string() }),
]);
type WorkerRequest = z.infer<typeof workerRequest>;
type Plan = { intent: Intent; agent: AgentProfile };
export type Work = Plan & Material & { id: number; lease: string };
type Job = {
  id: number;
  lease: string;
  plan: string;
  state: string;
  revision: string;
  marker: string;
  commit_write: number;
  can_publish: number;
  writer: number;
};
const timeout = 60000;
function plan(config: Configuration, intent: Intent) {
  const route = resolveEvent(config, intent);
  if (!route.matched) return null;
  if (intent.mention && route.mention !== intent.mention) return null;
  if (
    (route.development ? (route.development.base ?? null) : undefined) !==
    intent.development?.configuredBase
  )
    return null;
  return { intent, agent: config.agents.find((a) => a.name === route.agent)! };
}

export function fleet(
  db: DatabaseSync,
  current: () => Configuration,
  platform?: Platform,
  publish = false,
) {
  db.exec(`CREATE TABLE IF NOT EXISTS workers(
   name TEXT PRIMARY KEY,seen INTEGER NOT NULL,runtimes TEXT NOT NULL,drain INTEGER NOT NULL DEFAULT 0
 ) STRICT;
 CREATE TABLE IF NOT EXISTS cursor(repository TEXT PRIMARY KEY,since TEXT NOT NULL,error TEXT NOT NULL DEFAULT '') STRICT;
 CREATE TABLE IF NOT EXISTS jobs(
   id INTEGER PRIMARY KEY, event_key TEXT UNIQUE NOT NULL,plan TEXT NOT NULL,version INTEGER NOT NULL,
   work_item TEXT NOT NULL,writer INTEGER NOT NULL,runtime TEXT NOT NULL,state TEXT NOT NULL,
   node TEXT,lease TEXT,until_ms INTEGER,attempt INTEGER NOT NULL DEFAULT 0,revision TEXT,
   marker TEXT,commit_write INTEGER DEFAULT 0,note TEXT NOT NULL DEFAULT '',result TEXT,url TEXT
 ) STRICT;
 CREATE INDEX IF NOT EXISTS active_jobs ON jobs(state,work_item);
 UPDATE jobs SET state='uncertain',note='服务重启，写回阶段和结果未知，请核对远端回执' WHERE state='publishing';`);
  // Older rows have no record of write consent. Keep them in preview on upgrade.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('jobs') WHERE name='can_publish'").get())
    db.exec("ALTER TABLE jobs ADD COLUMN can_publish INTEGER NOT NULL DEFAULT 0");
  const job = (id: number) =>
    db.prepare("SELECT * FROM jobs WHERE id=?").get(id) as Job | undefined;
  const unpack = (j: Job) => JSON.parse(j.plan) as Plan;
  function settle(j: Job, state: string, note = "", url: string | null = null) {
    db.prepare(
      "UPDATE jobs SET state=?,note=?,url=?,until_ms=NULL WHERE id=? AND lease=? AND state=?",
    ).run(state, note, url, j.id, j.lease, j.state);
  }
  function expire() {
    db.prepare(`UPDATE jobs SET state=CASE WHEN writer THEN 'blocked' WHEN state='stopping' THEN 'stopped' ELSE 'queued' END,
     note=CASE WHEN writer THEN '节点失联，请确认进程退出并保存工作区后解除阻塞' ELSE '租约过期' END,lease=NULL,until_ms=NULL
     WHERE state IN ('running','stopping') AND until_ms<=?`).run(Date.now());
  }
  function invalidate(id: number) {
    db.prepare(
      "UPDATE jobs SET state=CASE state WHEN 'queued' THEN 'stale' ELSE 'stopping' END,note='配置或 GitHub 状态已改变' WHERE id=? AND state IN ('queued','running')",
    ).run(id);
  }
  function configure() {
    const config = current();
    for (const row of db
      .prepare("SELECT id,plan FROM jobs WHERE state IN ('queued','running')")
      .all()) {
      const { intent } = JSON.parse(String(row.plan)) as Plan;
      if (JSON.stringify(plan(config, intent)) !== row.plan) invalidate(Number(row.id));
    }
    const repos = new Set(config.bindings.filter((b) => b.enabled).map((b) => b.repository));
    for (const r of db.prepare("SELECT repository FROM cursor").all())
      if (!repos.has(String(r.repository)))
        db.prepare("DELETE FROM cursor WHERE repository=?").run(String(r.repository));
    for (const repository of repos)
      db.prepare("INSERT OR IGNORE INTO cursor(repository,since) VALUES(?,?)").run(
        repository,
        new Date().toISOString(),
      );
  }
  if (platform) configure();
  async function sync(repository: string, number: number, since?: string) {
    const config = current();
    if (!platform || !config.bindings.some((b) => b.repository === repository && b.enabled))
      throw new Error("需启用 GitHub 并配置仓库绑定");
    const candidates = await platform.discover(repository, number, config);
    if (current().version !== config.version) throw new Error("配置已变化，请重新同步");
    const item = repository + "#" + number;
    const plans = candidates.map((i) => plan(config, i)).filter((p) => p !== null);
    for (const row of db
      .prepare("SELECT id,plan FROM jobs WHERE work_item=? AND state IN ('queued','running')")
      .all(item)) {
      if (!plans.some((p) => JSON.stringify(p) === row.plan)) invalidate(Number(row.id));
    }
    let count = 0;
    for (const p of plans) {
      const i = p.intent;
      if (since && Date.parse(i.createdAt) < Math.floor(Date.parse(since) / 1000) * 1000) continue;
      const insert = db
        .prepare(`INSERT OR IGNORE INTO jobs(event_key,plan,version,work_item,writer,runtime,can_publish,state)
       VALUES(?,?,?,?,?,?,?,'queued')`)
        .run(
          identity(i),
          JSON.stringify(p),
          config.version,
          i.repository + "#" + i.number,
          Number(effectivePermissions(p.agent, i) !== "read-only"),
          p.agent.runtime,
          Number(publish),
        );
      count += Number(insert.changes);
    }
    return { added: count };
  }
  let scanning = false;
  async function scan() {
    if (!platform || scanning) return;
    scanning = true;
    try {
      for (const row of db.prepare("SELECT * FROM cursor").all()) {
        const repo = String(row.repository),
          since = String(row.since);
        const start = new Date(Math.max(Date.parse(since), Date.now() - 10000)).toISOString();
        try {
          const numbers = await platform.updated(repo, since);
          let failure: string | undefined;
          for (const number of numbers) {
            try {
              await sync(repo, number, since);
            } catch (error) {
              failure ??= `#${number} ${reason(error)}`;
            }
          }
          if (failure) throw new Error(failure);
          db.prepare("UPDATE cursor SET since=?,error='' WHERE repository=? AND since=?").run(
            start,
            repo,
            since,
          );
        } catch (e) {
          db.prepare("UPDATE cursor SET error=? WHERE repository=?").run(reason(e), repo);
        }
      }
    } finally {
      scanning = false;
    }
  }
  function status() {
    expire();
    return {
      github: !!platform,
      publish,
      repositories: db.prepare("SELECT * FROM cursor").all(),
      workers: db
        .prepare("SELECT *,seen>? AS online FROM workers ORDER BY name")
        .all(Date.now() - timeout),
      jobs: db
        .prepare(`WITH job_sources AS (
        SELECT *, CASE
          WHEN json_extract(plan,'$.intent.mention') <> '' THEN 'app_mention'
          -- Native reviews store their request ID in assignment.
          WHEN json_extract(plan,'$.intent.event') = 'review_requested'
            AND json_extract(plan,'$.intent.assignment') <> '' THEN 'review_request'
          -- Native follow-ups retain the assignment ID and use the comment ID as eventId.
          WHEN json_extract(plan,'$.intent.event') IN ('issue_assigned','pull_request_assigned')
            AND json_extract(plan,'$.intent.assignment') <> ''
            AND json_extract(plan,'$.intent.eventId') <> '' THEN
            CASE WHEN json_extract(plan,'$.intent.eventId') = json_extract(plan,'$.intent.assignment')
              THEN 'assignment' ELSE 'assignment_follow_up' END
          ELSE 'unknown'
        END AS source FROM jobs
      )
      SELECT id,version,work_item AS item,json_extract(plan,'$.intent.event') AS event,
      json_extract(plan,'$.intent.actor') AS actor,json_extract(plan,'$.intent.target') AS target,
      json_extract(plan,'$.intent.mention') AS mention,source,
      CASE WHEN source = 'assignment_follow_up' THEN
        CASE WHEN json_extract(plan,'$.intent.event') = 'pull_request_assigned'
          OR json_type(plan,'$.intent.development.replyOnPull') = 'true'
          THEN 'pull_request' ELSE 'issue' END
      END AS commentLocation,
      json_extract(plan,'$.intent.head') AS head,json_extract(plan,'$.agent.name') AS agent,
      json_extract(plan,'$.intent.development.baseBranch') AS baseBranch,
      json_extract(plan,'$.intent.development.pull.number') AS pull,
      state,node,attempt,note,url,result FROM job_sources ORDER BY state IN ('queued','running','stopping','blocked','publishing','uncertain') DESC,id DESC LIMIT 100`)
        .all(),
    };
  }
  async function operate(op: z.infer<typeof operation>) {
    expire();
    if (op.action === "sync") {
      const { owner, name, number } = target(op.item);
      return sync((owner + "/" + name).toLowerCase(), number);
    }
    if ("name" in op) {
      db.prepare("UPDATE workers SET drain=? WHERE name=?").run(
        Number(op.action === "drain"),
        op.name,
      );
    } else if (op.action === "stop") {
      db.prepare(`UPDATE jobs SET state=CASE WHEN state='queued' THEN 'stopped' ELSE 'stopping' END,note='管理员请求停止'
     WHERE id=? AND state IN ('queued','running')`).run(op.id);
    } else if (op.action === "retry") {
      db.prepare(
        "UPDATE jobs SET state='queued',lease=NULL, note='' WHERE id=? AND state='failed'",
      ).run(op.id);
    } else if (op.action === "dismiss") {
      db.prepare(
        "UPDATE jobs SET state='stopped',note='管理员已核对远端并关闭，不会重发' WHERE id=? AND state='uncertain'",
      ).run(op.id);
    } else if (op.action === "release") {
      db.prepare(
        "UPDATE jobs SET state='stopped',note='管理员确认工作区已保全并解除阻塞' WHERE id=? AND state='blocked'",
      ).run(op.id);
    } else {
      const j = job(op.id);
      if (j?.state === "uncertain" && platform) {
        const url = await platform.receipt(unpack(j).intent, j.marker, !!j.commit_write);
        if (url) settle(j, "completed", "回读已确认", url);
      }
    }
    return status();
  }
  async function valid(j: Job) {
    const { intent: i } = unpack(j);
    const config = current();
    const candidates = await platform!.discover(i.repository, i.number, config);
    return candidates.some((candidate) => JSON.stringify(plan(current(), candidate)) === j.plan);
  }
  function owns(j: Job) {
    expire();
    const now = job(j.id)!;
    return now.lease === j.lease && now.state === "running";
  }
  async function worker(input: WorkerRequest) {
    if (!platform) throw new Error("未启用 GitHub");
    expire();
    if (input.action === "claim") {
      const node = db
        .prepare(`INSERT INTO workers(name,seen,runtimes) VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET
     seen=excluded.seen,runtimes=excluded.runtimes RETURNING drain`)
        .get(input.name, Date.now(), input.runtimes.join(","))!;
      if (node.drain) return null;
      const j = db
        .prepare(`UPDATE jobs SET state='running',lease=?,node=?,attempt=attempt+1,until_ms=?,note=''
       WHERE id=(SELECT q.id FROM jobs q WHERE q.state='queued'
       AND q.runtime IN (SELECT value FROM json_each(?))
       AND NOT EXISTS(SELECT 1 FROM jobs a WHERE
        (a.state IN ('running','stopping') AND a.node=?) OR
        ((a.work_item=q.work_item OR (
           json_extract(q.plan,'$.intent.branch')<>'' AND
           json_extract(q.plan,'$.intent.repositoryId')=json_extract(a.plan,'$.intent.repositoryId') AND
           json_extract(q.plan,'$.intent.branch')=json_extract(a.plan,'$.intent.branch')
         )) AND a.state IN ('running','stopping','blocked','publishing','uncertain')))
       ORDER BY q.id LIMIT 1) RETURNING *`)
        .get(
          randomUUID(),
          input.name,
          Date.now() + timeout,
          JSON.stringify(input.runtimes),
          input.name,
        ) as Job | undefined;
      if (!j) return null;
      try {
        if (!(await valid(j))) {
          settle(j, "stale", "指派已变化");
          return null;
        }
        const p = unpack(j);
        const material = await platform.material(p.intent, true);
        if (!owns(j)) {
          settle({ ...j, state: "stopping" }, "stopped");
          return null;
        }
        db.prepare("UPDATE jobs SET revision=?,until_ms=? WHERE id=?").run(
          material.revision,
          Date.now() + timeout,
          j.id,
        );
        return { ...p, ...material, id: j.id, lease: j.lease } satisfies Work;
      } catch (e) {
        settle(j, "failed", reason(e));
        return null;
      }
    }
    const j = job(input.id);
    if (!j || j.lease !== input.lease || !["running", "stopping"].includes(j.state)) return false;
    db.prepare("UPDATE workers SET seen=? WHERE name=(SELECT node FROM jobs WHERE id=?)").run(
      Date.now(),
      j.id,
    );
    if (j.state === "stopping") {
      if (input.action !== "heartbeat") settle(j, "stopped", "节点已结束本轮");
      return false;
    }
    if (input.action === "heartbeat") {
      db.prepare("UPDATE jobs SET until_ms=? WHERE id=?").run(Date.now() + timeout, j.id);
      return true;
    }
    if (input.action === "fail") {
      settle(j, "failed", input.error);
      return true;
    }
    const i = unpack(j).intent;
    if (!j.writer && input.result.files.length) {
      settle(j, "failed", "只读任务提交了文件");
      return false;
    }
    try {
      if (!(await valid(j)) || (await platform.material(i, false)).revision !== j.revision) {
        settle(j, "stale", "指派、提交或上下文已变化");
        return false;
      }
    } catch (e) {
      settle(j, "failed", reason(e));
      return false;
    }
    if (!owns(j)) {
      settle({ ...j, state: "stopping" }, "stopped");
      return false;
    }
    const marker = "<!-- braid:" + randomUUID() + " -->";
    const shouldPublish = publish && j.can_publish === 1;
    db.prepare(
      "UPDATE jobs SET state=?,marker=?,commit_write=?,result=?,until_ms=NULL WHERE id=?",
    ).run(
      shouldPublish ? "publishing" : "preview",
      marker,
      Number(input.result.files.length > 0),
      input.result.text,
      j.id,
    );
    if (shouldPublish) {
      const pending = { ...j, state: "publishing" };
      try {
        const url = await platform.publish(i, marker, input.result);
        settle(pending, "completed", "", url);
      } catch (error) {
        if (error instanceof IssuePublishError) {
          const retryable =
            error.rejected && (error.stage === "access" || error.stage === "branch");
          settle(
            pending,
            retryable ? "failed" : "uncertain",
            issuePublishNote(i, error, retryable),
          );
        } else if (error instanceof GitHubRejected) settle(pending, "failed", reason(error));
        else
          settle(
            pending,
            "uncertain",
            i.development && !i.development.pull && input.result.files.length
              ? "写回阶段和结果未知，请核对分支 " + i.branch + "、提交和 PR，禁止直接重发。"
              : "未确认写回结果。请核对回执，禁止直接重发。",
          );
      }
    }
    return true;
  }
  return { status, configure, operate, scan, worker, sync };
}

function issuePublishNote(i: Intent, error: IssuePublishError, retryable: boolean) {
  const status = error.status === undefined ? "" : "（HTTP " + error.status + "）";
  const outcome = (error.rejected ? "GitHub 拒绝请求" : "结果未知") + status;
  const branch = i.branch;
  const phases = {
    access: ["获取写入凭据", "本轮未发出写入请求。请核对 GitHub App 的安装和授权。"],
    branch: ["创建分支", "本轮未确认任何写入。请核对远端分支 " + branch + "。"],
    commit: ["创建提交", "已确认创建分支 " + branch + "。请核对该分支的提交记录。"],
    pull: [
      "创建 PR",
      "已确认创建分支 " +
        branch +
        " 并写入提交。请核对该分支指向 " +
        (i.development?.baseBranch ?? "目标基线") +
        " 的 PR。",
    ],
  };
  const [stage, next] = phases[error.stage];
  return (
    "写回阶段「" + stage + "」，" + outcome + "。" + next + (retryable ? "" : "禁止直接重发。")
  );
}

function reason(e: unknown) {
  return e instanceof Error && !(e instanceof z.ZodError)
    ? e.message.slice(0, 256)
    : "GitHub 数据格式异常";
}
