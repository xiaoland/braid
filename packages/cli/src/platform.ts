import { readFileSync } from "node:fs";
import { sign } from "node:crypto";
import { z } from "zod";
import { buildContext } from "@braid/context";
import { github, parse, readSnapshot, target } from "./github.ts";
import { intents, type Intent } from "./source.ts";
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

export class GitHubRejected extends Error {}

export function writePermission(event: Intent["event"], hasFiles: boolean) {
  if (hasFiles) {
    if (event !== "pull_request_assigned") throw new Error("当前角色无分支写权限");
    return "contents";
  }
  return event === "issue_assigned" ? "issues" : "pull_requests";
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
    const message = "GitHub HTTP " + result.status + " · " + path.split("?")[0];
    if ([400, 401, 403, 404, 422].includes(result.status)) throw new GitHubRejected(message);
    throw new Error(message);
  }
  return result;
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
  async function access(
    repository: string,
    mode: "read" | "contents" | "pull_requests" | "issues" | "checkout" = "read",
  ) {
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
          permissions:
            mode === "checkout"
              ? { contents: "read" }
              : mode === "read"
                ? { contents: "read", issues: "read", pull_requests: "read" }
                : { [mode]: "write" },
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
  const issuePath = (i: Intent) => "/repos/" + i.repository + "/issues/" + i.number + "/comments";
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
      const snapshot = await readSnapshot(github(token), target(i.repository + "#" + i.number));
      if (
        snapshot.id !== i.itemId ||
        snapshot.state === "closed" ||
        (snapshot.kind === "pull_request" &&
          (snapshot.state === "merged" || snapshot.head !== i.head || snapshot.base !== i.base))
      )
        throw new Error("GitHub 工作项已变化");
      const context = await buildContext(snapshot, { maxBytes: 524288 });
      return {
        revision: context.revision,
        text: context.text,
        gitToken: checkout && i.head ? await access(i.repository, "checkout") : "",
      };
    },
    async publish(i, marker, result) {
      const token = await access(i.repository, writePermission(i.event, result.files.length > 0));
      const body = result.text + "\n\n" + marker;
      if (result.files.length) {
        const fileChanges = {
          additions: result.files.flatMap((f) =>
            f.kind === "write" ? [{ path: f.path, contents: f.contents }] : [],
          ),
          deletions: result.files.flatMap((f) => (f.kind === "delete" ? [{ path: f.path }] : [])),
        };
        const input = {
          branch: { repositoryNameWithOwner: i.repository, branchName: i.branch },
          expectedHeadOid: i.head,
          message: { headline: "Braid · PR #" + i.number, body },
          fileChanges,
        };
        const response = await request(token, "/graphql", {
          query:
            "mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{url}}}",
          variables: { input },
        });
        return parse(
          await response.json(),
          z.object({ createCommitOnBranch: z.object({ commit: z.object({ url: z.url() }) }) }),
        ).createCommitOnBranch.commit.url;
      }
      const review = i.event === "review_requested";
      const response = await request(
        token,
        review ? reviewPath(i) : issuePath(i),
        review ? { body, commit_id: i.head, event: "COMMENT" } : { body },
      );
      return z.object({ html_url: z.url() }).parse(await response.json()).html_url;
    },
    async receipt(i, marker, commit) {
      const token = await access(i.repository);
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
