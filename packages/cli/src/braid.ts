import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { once } from "node:events";
import { parseArgs } from "node:util";
import { codexRuntime } from "@botiverse/oar/runtimes/codex";
import { buildContext } from "@braid/context";
import { github, readSnapshot, target } from "./github.ts";
import { controlServer, host } from "./control.ts";
import { controlClient } from "./client.ts";
import { reviewRequests } from "./reviews.ts";

const usage = `Braid · GitHub 工作记忆和配置管理

  braid context owner/repo#123 [--json] [--max-bytes 524288]
  braid doctor
  braid serve --data <目录> [--port 7341]
  braid config [版本号] [--port 7341]
  braid apply <配置.json> [--port 7341]
  braid preview <事件.json> [--config <配置.json>] [--port 7341]
  braid reviews owner/repo#123 [--port 7341]

context  只读获取 Issue 或 PR 上下文。使用 GH_TOKEN、GITHUB_TOKEN 或 gh 的登录凭据。
doctor   通过 OAR 探测本机 Codex 安装，不调用模型。
serve    启动本机管理台。管理命令使用 BRAID_ADMIN_TOKEN。
config   导出当前配置。apply 按版本应用配置。preview 仅模拟匹配。
reviews  按生效配置预览 GitHub 上待处理的评审请求，不接单或发布评审。`;

function file(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}
async function manage(command: string, args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      port: { type: "string", default: "7341" },
      data: { type: "string" },
      config: { type: "string" },
    },
  });
  const [name] = positionals;
  if (positionals.length > 1) throw new Error(usage);
  if (command !== "serve" && values.data !== undefined) throw new Error(usage);
  if (command !== "preview" && values.config !== undefined) throw new Error(usage);
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("端口需介于 1 至 65535。");
  const token = process.env.BRAID_ADMIN_TOKEN;
  if (!token || !/^[!-~]{16,}$/.test(token))
    throw new Error("请设置 BRAID_ADMIN_TOKEN，至少 16 个可打印的非空格 ASCII 字符。");
  const base = "http://" + host + ":" + port;
  if (command === "serve") {
    if (!values.data || name !== undefined) throw new Error(usage);
    mkdirSync(values.data, { recursive: true, mode: 0o700 });
    const server = controlServer(join(values.data, "braid-control.sqlite3"), token);
    server.listen(port, host);
    await once(server, "listening");
    console.log("Braid 管理台 " + base);
    return;
  }
  const client = controlClient(base, token);
  let answer;
  if (command === "config") {
    if (name !== undefined && (!/^\d+$/.test(name) || !Number.isSafeInteger(Number(name))))
      throw new Error(usage);
    answer = await client.read(name === undefined ? undefined : Number(name));
  } else if (command === "reviews") {
    if (!name) throw new Error(usage);
    const location = target(name);
    const config = await client.read();
    answer = await reviewRequests(github(githubToken()), location, config);
  } else {
    if (!name) throw new Error(usage);
    answer =
      command === "apply"
        ? await client.apply(file(name))
        : await client.preview(
            values.config ? file(values.config) : await client.read(),
            file(name),
          );
  }
  console.log(JSON.stringify(answer, null, 2));
}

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
  const [command, ...args] = process.argv.slice(2);
  if (!command || [command, ...args].some((arg) => arg === "--help" || arg === "-h")) {
    console.log(usage);
    return;
  }
  if (["serve", "config", "apply", "preview", "reviews"].includes(command))
    return manage(command, args);
  if (command === "doctor" && args.length === 0) {
    const installation = await codexRuntime.installation?.();
    if (installation?.kind !== "available") process.exitCode = 1;
    console.log(JSON.stringify({ runtime: codexRuntime.id, installation }));
    return;
  }
  if (command !== "context") throw new Error(usage);
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      json: { type: "boolean" },
      "max-bytes": { type: "string" },
    },
  });
  const [name] = positionals;
  if (!name || positionals.length !== 1) throw new Error(usage);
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
