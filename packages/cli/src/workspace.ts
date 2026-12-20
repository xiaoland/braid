import { resolve } from "node:path";
import { lstat, readFile, realpath } from "node:fs/promises";
import type { Work } from "./fleet.ts";
import { git } from "./git.ts";
import { fileChange, type Outcome } from "./platform.ts";
import { prepareReview } from "./review-material.ts";

export async function checkout(dir: string, work: Work, signal: AbortSignal) {
  const { intent: i } = work;
  if (!i.head) return;
  await git(dir, ["init", "--quiet"], signal);
  const refs = [
    i.development && !i.development.pull
      ? "+refs/heads/" + i.development.baseBranch + ":refs/braid/head"
      : "+refs/pull/" + (i.development?.pull?.number ?? i.number) + "/head:refs/braid/head",
  ];
  if (i.event === "review_requested") refs.push(i.base + ":refs/braid/base");
  await git(
    dir,
    [
      "fetch",
      "--quiet",
      "--no-tags",
      "--no-recurse-submodules",
      "https://github.com/" + i.repository + ".git",
      ...refs,
    ],
    signal,
    work.gitToken,
  );
  if ((await git(dir, ["rev-parse", "refs/braid/head"], signal)).trim() !== i.head)
    throw new Error("检出时分支已更新");
  await git(dir, ["checkout", "--quiet", "--detach", i.head], signal);
  work.gitToken = "";
  if (i.event === "review_requested") return prepareReview(dir, i.base, i.head, signal);
}

// Send a bounded proposal, never repository credentials, executable hooks or a push command.
export async function changes(dir: string, head: string, signal: AbortSignal) {
  const paths = new Set<string>();
  for (const args of [
    ["diff", "--no-renames", "--name-only", "-z", head, "--"],
    ["ls-files", "--others", "--exclude-standard", "-z"],
  ]) {
    for (const path of (await git(dir, args, signal)).split("\0")) if (path) paths.add(path);
  }
  if (paths.size > 100) throw new Error("最多支持 100 个文件");
  const root = await realpath(dir);
  const result: Outcome["files"] = [];
  let bytes = 0;
  for (const path of paths) {
    const deletion = fileChange.parse({ kind: "delete", path });
    const file = resolve(root, path);
    const stat = await lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!stat) {
      result.push(deletion);
      continue;
    }
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      (await realpath(file)) !== file ||
      (stat.mode & 0o111) !== 0
    )
      throw new Error("当前仅支持修改普通非可执行文件");
    bytes += stat.size;
    if (bytes > 512 * 1024) throw new Error("文件变更超过 512 KiB");
    result.push({ kind: "write", path, contents: await readFile(file, "base64") });
  }
  return result;
}
