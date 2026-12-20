import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { codexRuntime } from "@botiverse/oar/runtimes/codex";
import { buildContext } from "@braid/context";
import { github, readSnapshot, target } from "./github.ts";

const usage = `Braid · GitHub 工作记忆预览

  braid context owner/repo#123 [--json] [--max-bytes 524288]
  braid doctor

context  只读获取 Issue 或 PR 上下文。使用 GH_TOKEN、GITHUB_TOKEN 或 gh 的登录凭据。
doctor   通过 OAR 探测本机 Codex 安装，不调用模型。`;

function githubToken(): string {
  const env = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (env) return env;
  try {
    return execFileSync("gh", ["auth", "token", "--hostname", "github.com"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 10000,
    }).trim();
  } catch {
    throw new Error("没有可用的 GitHub 凭据。请设置 GH_TOKEN 或通过 gh 登录 github.com。");
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      help: { type: "boolean", short: "h" },
      json: { type: "boolean" },
      "max-bytes": { type: "string" },
    },
    allowPositionals: true,
  });
  const [command, name] = positionals;
  if (values.help || process.argv.length === 2) {
    console.log(usage);
    return;
  }
  if (command === "doctor" && positionals.length === 1 && values["max-bytes"] === undefined) {
    const installation = await codexRuntime.installation?.();
    if (installation?.kind !== "available") process.exitCode = 1;
    console.log(JSON.stringify({ runtime: codexRuntime.id, installation }));
    return;
  }
  if (command !== "context" || !name || positionals.length !== 2) throw new Error(usage);
  const location = target(name);
  const maxBytes = Number(values["max-bytes"] ?? 524288);
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error("--max-bytes 需要正整数。");
  const snapshot = await readSnapshot(github(githubToken()), location);
  const context = await buildContext(snapshot, { maxBytes });
  process.stdout.write(values.json ? JSON.stringify(context) + "\n" : context.text + "\n");
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : "读取失败。");
  process.exitCode = 1;
}
