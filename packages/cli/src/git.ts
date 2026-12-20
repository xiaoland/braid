import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const timeout = 120000;
const options = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];

function environment(auth?: string) {
  return {
    PATH: process.env.PATH,
    LANG: "C",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    ...(auth
      ? {
          GIT_CONFIG_COUNT: "2",
          GIT_CONFIG_KEY_0: "http.https://github.com/.extraHeader",
          GIT_CONFIG_VALUE_0:
            "Authorization: Basic " + Buffer.from("x-access-token:" + auth).toString("base64"),
          GIT_CONFIG_KEY_1: "http.followRedirects",
          GIT_CONFIG_VALUE_1: "false",
        }
      : {}),
  };
}

function failure(args: string[]) {
  return new Error("Git 操作失败 · " + args[0]);
}

export async function git(cwd: string, args: string[], signal: AbortSignal, auth?: string) {
  try {
    const { stdout } = await run("git", [...options, ...args], {
      cwd,
      env: environment(auth),
      signal,
      timeout,
      maxBuffer: 1024 * 1024,
    });
    return stdout;
  } catch {
    throw failure(args);
  }
}

export async function* gitOutput(cwd: string, args: string[], signal: AbortSignal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
  deadline.throwIfAborted();
  const child = spawn("git", [...options, ...args], {
    cwd,
    env: environment(),
    signal: deadline,
    stdio: ["ignore", "pipe", "ignore"],
  });
  let failed = false;
  child.once("error", () => {
    failed = true;
  });
  const closed = new Promise((resolve) => child.once("close", resolve));
  try {
    for await (const chunk of child.stdout as AsyncIterable<Buffer>) yield chunk;
    if ((await closed) !== 0 || failed || deadline.aborted) throw failure(args);
  } catch {
    throw failure(args);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  }
}
