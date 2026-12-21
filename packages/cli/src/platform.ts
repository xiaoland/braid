import { readFileSync } from "node:fs";
import { sign } from "node:crypto";
import { z } from "zod";
import { buildContext } from "@braid/context";
import { github, parse, readSnapshot, target } from "./github.ts";
import { intents, type Intent } from "./source.ts";
import { canWrite } from "./profile.ts";
import type { Configuration } from "./config.ts";

export const fileChange = z
  .discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("delete"), path: z.string() }),
    z.strictObject({ kind: z.literal("write"), path: z.string(), contents: z.base64() }),
  ])
  .refine(
    ({ path }) =>
      path.length > 0 &&
      path.length < 512 &&
      !path.includes("\\") &&
      !/\p{Cc}/u.test(path) &&
      path
        .split("/")
        .every(
          (part) => part && part !== "." && part !== ".." && !/^\.(git|github)(\.|$)/i.test(part),
        ),
    "非法变更路径",
  );
export const outcome = z.strictObject({
  text: z.string().trim().min(1).max(30000),
  files: z.array(fileChange).max(100),
});
export type Outcome = z.infer<typeof outcome>;
export type Material = { revision: string; text: string; gitToken: string };
export interface Platform {
  updated(repository: string, since: string): Promise<number[]>;
  discover(repository: string, number: number, config: Configuration): Promise<Intent[]>;
  material(intent: Intent, checkout: boolean): Promise<Material>;
  publish(intent: Intent, marker: string, result: Outcome): Promise<string>;
  receipt(intent: Intent, marker: string, commit: boolean): Promise<string | null>;
}

class GitHubHttpError extends Error {
  readonly status: number;
  constructor(status: number, path: string) {
    super("GitHub HTTP " + status + " · " + path.split("?")[0]);
    this.status = status;
  }
}

export class GitHubRejected extends GitHubHttpError {}

export class IssuePublishError extends Error {
  readonly status: number | undefined;
  readonly rejected: boolean;

  readonly stage: "access" | "branch" | "commit" | "pull";
  constructor(stage: IssuePublishError["stage"], error: unknown) {
    super("Issue 发布未完成");
    this.stage = stage;
    this.status = error instanceof GitHubHttpError ? error.status : undefined;
    this.rejected = error instanceof GitHubRejected;
  }
}

export function writePermission(i: Pick<Intent, "event" | "development">, hasFiles: boolean) {
  if (hasFiles) {
    if (!canWrite(i)) throw new Error("当前角色无分支写权限");
    return "contents";
  }
  return i.event === "issue_assigned" && !i.development?.replyOnPull ? "issues" : "pull_requests";
}

function destination(i: Intent) {
  return i.development?.replyOnPull && i.development.pull ? i.development.pull.number : i.number;
}

export async function deliveryContext(query: ReturnType<typeof github>, i: Intent) {
  const root = await readSnapshot(query, target(i.repository + "#" + i.number));
  if (
    root.id !== i.itemId ||
    root.state === "closed" ||
    (i.event === "issue_assigned") !== (root.kind === "issue")
  )
    throw new Error("GitHub 工作项已变化");
  const pull = i.development?.pull;
  let current = root;
  if (root.kind === "pull_request" && i.originIssue) {
    const source = await readSnapshot(query, target(i.repository + "#" + i.originIssue));
    if (source.kind !== "issue") throw new Error("无法确认研发 Issue");
    current = {
      ...root,
      issues: [source, ...root.issues.filter((issue) => issue.id !== source.id)],
    };
  }
  if (pull) {
    const pr = await readSnapshot(query, target(i.repository + "#" + pull.number));
    if (
      root.kind !== "issue" ||
      pr.kind !== "pull_request" ||
      pr.id !== pull.id ||
      pr.state === "closed"
    )
      throw new Error("关联 PR 已变化");
    // Closing references may lag and aren't guaranteed for non-default bases.
    current = { ...pr, issues: [root, ...pr.issues.filter((issue) => issue.id !== root.id)] };
  }
  if (
    current.kind === "pull_request" &&
    (current.state === "merged" || current.head !== i.head || current.base !== i.base)
  )
    throw new Error("GitHub 工作项已变化");
  return buildContext(current, { maxBytes: 524288 });
}

async function request(
  token: string,
  path: string,
  body?: unknown,
  accept = "application/vnd.github+json",
) {
  const result = await fetch("https://api.github.com" + path, {
    headers: {
      authorization: "Bearer " + token,
      "user-agent": "braid",
      accept,
      "content-type": "application/json",
    },
    ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (!result.ok) {
    if ([400, 401, 403, 404, 422].includes(result.status))
      throw new GitHubRejected(result.status, path);
    throw new GitHubHttpError(result.status, path);
  }
  return result;
}

type Access = "read" | "contents" | "pull_requests" | "issues" | "checkout" | "open_pull";
export function permissions(mode: Access): Record<string, "read" | "write"> {
  switch (mode) {
    case "checkout":
      return { contents: "read" };
    case "read":
      return { contents: "read", issues: "read", pull_requests: "read" };
    // GitHub checks visibility of both refs on private repositories.
    case "open_pull":
      return { contents: "read", pull_requests: "write" };
    default:
      return { [mode]: "write" };
  }
}

export function githubApp(id: string, keyFile: string): Platform {
  if (!/^\d+$/.test(id) || !keyFile) throw new Error("需要 BRAID_APP_ID 与 BRAID_APP_KEY_FILE");
  const key = readFileSync(keyFile);
  function jwt() {
    const now = Math.floor(Date.now() / 1000);
    const head = [
      { alg: "RS256", typ: "JWT" },
      { iat: now - 60, exp: now + 480, iss: id },
    ]
      .map((x) => Buffer.from(JSON.stringify(x)).toString("base64url"))
      .join(".");
    return head + "." + sign("RSA-SHA256", Buffer.from(head), key).toString("base64url");
  }
  const cache = new Map<string, { token: string; until: number }>();
  let publisher = "";
  async function access(repository: string, mode: Access = "read") {
    const cached = cache.get(repository + ":" + mode);
    if (mode === "read" && cached && cached.until > Date.now()) return cached.token;
    const installation = z
      .object({ id: z.int(), app_slug: z.string() })
      .parse(await (await request(jwt(), "/repos/" + repository + "/installation")).json());
    publisher = installation.app_slug + "[bot]";
    const data = z.object({ token: z.string(), expires_at: z.string() }).parse(
      await (
        await request(jwt(), "/app/installations/" + installation.id + "/access_tokens", {
          repositories: [repository.split("/")[1]],
          permissions: permissions(mode),
        })
      ).json(),
    );
    if (mode === "read")
      cache.set(repository + ":" + mode, {
        token: data.token,
        until: Date.parse(data.expires_at) - 120000,
      });
    return data.token;
  }
  const issuePath = (i: Intent) =>
    "/repos/" + i.repository + "/issues/" + destination(i) + "/comments";
  const reviewPath = (i: Intent) => "/repos/" + i.repository + "/pulls/" + i.number + "/reviews";
  return {
    async updated(repository, since) {
      const token = await access(repository),
        result = new Set<number>();
      for (let page = 1; ; page++) {
        const response = await request(
          token,
          "/repos/" +
            repository +
            "/issues?state=open&sort=updated&direction=asc&per_page=100&page=" +
            page +
            "&since=" +
            encodeURIComponent(since),
        );
        const issues = z
          .array(z.object({ number: z.int().positive() }))
          .parse(await response.json());
        for (const i of issues) result.add(i.number);
        if (issues.length < 100) return [...result];
      }
    },
    async discover(repository, number, config) {
      return intents(
        github(await access(repository)),
        target(repository + "#" + number),
        config,
        publisher,
      );
    },
    async material(i, checkout) {
      const token = await access(i.repository);
      const context = await deliveryContext(github(token), i);
      return {
        revision: context.revision,
        text: context.text,
        gitToken: checkout && i.head ? await access(i.repository, "checkout") : "",
      };
    },
    async publish(i, marker, result) {
      const body = result.text + "\n\n" + marker;
      const mode = writePermission(i, result.files.length > 0);
      if (result.files.length) {
        const create = i.development && !i.development.pull ? i.development : undefined;
        let stage: IssuePublishError["stage"] = "access";
        try {
          const token = await access(i.repository, mode);
          const pullToken = create ? await access(i.repository, "open_pull") : "";
          const fileChanges = {
            additions: result.files.flatMap((f) =>
              f.kind === "write" ? [{ path: f.path, contents: f.contents }] : [],
            ),
            deletions: result.files.flatMap((f) => (f.kind === "delete" ? [{ path: f.path }] : [])),
          };
          const input = {
            branch: { repositoryNameWithOwner: i.repository, branchName: i.branch },
            expectedHeadOid: i.head,
            message: {
              headline: "Braid · " + (i.development ? "Issue #" : "PR #") + i.number,
              body,
            },
            fileChanges,
          };
          if (create) {
            stage = "branch";
            await request(token, "/repos/" + i.repository + "/git/refs", {
              ref: "refs/heads/" + i.branch,
              sha: i.head,
            });
          }
          stage = "commit";
          const response = await request(token, "/graphql", {
            query:
              "mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{url}}}",
            variables: { input },
          });
          const url = parse(
            await response.json(),
            z.object({ createCommitOnBranch: z.object({ commit: z.object({ url: z.url() }) }) }),
          ).createCommitOnBranch.commit.url;
          if (!create) return url;
          stage = "pull";
          const opened = await request(pullToken, "/repos/" + i.repository + "/pulls", {
            head: i.branch,
            base: create.baseBranch,
            draft: true,
            title: create.title.trim().slice(0, 220) || "Issue #" + i.number,
            body: "Closes #" + i.number + "\n\n" + body,
          });
          return z.object({ html_url: z.url() }).parse(await opened.json()).html_url;
        } catch (error) {
          if (create) throw new IssuePublishError(stage, error);
          throw error;
        }
      }
      const review = i.event === "review_requested";
      const response = await request(
        await access(i.repository, mode),
        review ? reviewPath(i) : issuePath(i),
        review ? { body, commit_id: i.head, event: "COMMENT" } : { body },
      );
      return z.object({ html_url: z.url() }).parse(await response.json()).html_url;
    },
    async receipt(i, marker, commit) {
      const token = await access(i.repository);
      if (commit && i.development && !i.development.pull) {
        const head = i.repository.split("/")[0] + ":" + i.branch;
        const response = await request(
          token,
          "/repos/" +
            i.repository +
            "/pulls?state=all&per_page=100&head=" +
            encodeURIComponent(head),
        );
        const pulls = z
          .array(
            z.object({
              html_url: z.url(),
              user: z.object({ login: z.string() }).nullable(),
              body: z.string().nullable(),
              head: z.object({ ref: z.string() }),
              base: z.object({ ref: z.string() }),
            }),
          )
          .parse(await response.json());
        return (
          pulls.find(
            (p) =>
              p.user?.login === publisher &&
              p.head.ref === i.branch &&
              p.base.ref === i.development?.baseBranch &&
              p.body?.trimEnd().endsWith(marker),
          )?.html_url ?? null
        );
      }
      if (commit) {
        const response = await request(
          token,
          "/repos/" + i.repository + "/commits?per_page=100&sha=" + encodeURIComponent(i.branch),
        );
        const commits = z
          .array(
            z.object({
              html_url: z.url(),
              author: z.object({ login: z.string() }).nullable(),
              commit: z.object({ message: z.string() }),
              parents: z.array(z.object({ sha: z.string() })),
            }),
          )
          .parse(await response.json());
        return (
          commits.find(
            (c) =>
              c.author?.login === publisher &&
              c.parents[0]?.sha === i.head &&
              c.commit.message.trimEnd().endsWith(marker),
          )?.html_url ?? null
        );
      }
      const review = i.event === "review_requested";
      for (let page = 1; ; page++) {
        const response = await request(
          token,
          (review ? reviewPath(i) : issuePath(i)) + "?per_page=100&page=" + page,
        );
        const rows = z
          .array(
            z.object({
              html_url: z.url(),
              user: z.object({ login: z.string() }).nullable(),
              body: z.string().nullable(),
              commit_id: z.string().optional(),
            }),
          )
          .parse(await response.json());
        const found = rows.find(
          (r) =>
            r.user?.login === publisher &&
            r.body?.trimEnd().endsWith(marker) &&
            (!review || r.commit_id === i.head),
        );
        if (found) return found.html_url;
        if (rows.length < 100) return null;
      }
    },
  };
}
