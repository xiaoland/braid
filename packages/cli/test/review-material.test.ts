import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { it } from "vite-plus/test";
import { prepareReview } from "../src/review-material.ts";

const exec = promisify(execFile);

async function repository(
  test: (dir: string, git: (...args: string[]) => Promise<string>) => Promise<void>,
) {
  const dir = await mkdtemp(join(tmpdir(), "braid-review-test-"));
  const git = async (...args: string[]) =>
    (
      await exec("git", ["-c", "core.hooksPath=/dev/null", ...args], {
        cwd: dir,
        env: {
          PATH: process.env.PATH,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          LANG: "C",
        },
        maxBuffer: 16 * 1024 * 1024,
      })
    ).stdout;
  try {
    await git("init", "-q", "-b", "main");
    await git("config", "user.name", "Braid test");
    await git("config", "user.email", "braid@example.invalid");
    await test(dir, git);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function readPages(directory: string, count: number, name: string, extension: string) {
  const result = [];
  for (let n = 1; n <= count; n++) {
    result.push(await readFile(join(directory, name + "-" + n + extension)));
  }
  return result;
}

it("attaches the complete small patch from the merge base to the pinned head", async () => {
  await repository(async (dir, git) => {
    await writeFile(join(dir, "code.txt"), "original\n");
    await git("add", ".");
    await git("commit", "-qm", "common");
    const mergeBase = (await git("rev-parse", "HEAD")).trim();
    await git("branch", "pull");
    await writeFile(join(dir, "base-only.txt"), "base advanced\n");
    await git("add", ".");
    await git("commit", "-qm", "base advanced");
    const base = (await git("rev-parse", "HEAD")).trim();
    await git("switch", "-q", "pull");
    await writeFile(join(dir, "code.txt"), "pull request\n");
    await git("commit", "-qam", "pull request");
    const head = (await git("rev-parse", "HEAD")).trim();
    await writeFile(join(dir, "code.txt"), "uncommitted\n");

    const review = await prepareReview(dir, base, head, new AbortController().signal);
    assert.equal(review.directory, undefined);
    assert.deepEqual(JSON.parse(review.text), {
      base,
      head,
      mergeBase,
      diff: await git("diff", base + "..." + head, "--"),
    });
  });
});

it("uses pages when JSON escaping would exceed the inline budget", async () => {
  await repository(async (dir, git) => {
    await git("commit", "--allow-empty", "-qm", "base");
    const base = (await git("rev-parse", "HEAD")).trim();
    await writeFile(join(dir, "escapes.txt"), "\\".repeat(40 * 1024));
    await git("add", ".");
    await git("commit", "-qm", "escapes");
    const head = (await git("rev-parse", "HEAD")).trim();
    const diff = await git("diff", base, head);
    assert.ok(Buffer.byteLength(diff) < 64 * 1024);
    assert.ok(Buffer.byteLength(JSON.stringify({ diff })) > 64 * 1024);

    const review = await prepareReview(dir, base, head, new AbortController().signal);
    assert.ok(review.directory);
    assert.equal(JSON.parse(review.text).diff, undefined);
    assert.ok(Buffer.byteLength(review.text) < 1024);
  });
});

it("indexes and preserves the patch for a 762-file release, including deleted files", async () => {
  await repository(async (dir, git) => {
    const deleted = Array.from({ length: 750 }, (_, n) => "archive-" + String(n).padStart(4, "0"));
    const old = "old name [notes]";
    const renamed = "release\nnotes";
    const archive = "historical record ".repeat(8) + "\n";
    for (const [n, name] of deleted.entries())
      await writeFile(join(dir, name), n + "\n" + archive.repeat(90));
    await writeFile(join(dir, old), "unchanged rename\n");
    await writeFile(join(dir, "type"), "replaced by a symlink\n");
    await git("add", ".");
    await git("commit", "-qm", "previous release");
    const base = (await git("rev-parse", "HEAD")).trim();
    for (const name of deleted) await rm(join(dir, name));
    await git("mv", "--", old, renamed);
    await rm(join(dir, "type"));
    await symlink("z-long.txt", join(dir, "type"));
    await writeFile(join(dir, "z-long.txt"), "发布🙂".repeat(10000));
    await writeFile(join(dir, "z-binary"), Buffer.from([0, 1, 2]));
    for (let n = 0; n < 8; n++) await writeFile(join(dir, "z-added-" + n), "new file\n");
    await git("add", ".");
    await git("commit", "-qm", "release");
    const head = (await git("rev-parse", "HEAD")).trim();
    const expected = await git("diff", base + "..." + head, "--");
    assert.ok(Buffer.byteLength(expected) > 9_300_000);
    await assert.rejects(
      exec("git", ["diff", base + "..." + head, "--"], { cwd: dir, maxBuffer: 1024 * 1024 }),
      { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" },
    );

    const review = await prepareReview(dir, base, head, new AbortController().signal);
    const manifest = JSON.parse(review.text);
    assert.ok(review.directory);
    assert.equal(manifest.base, base);
    assert.equal(manifest.head, head);
    assert.equal(manifest.mergeBase, base);
    assert.match(manifest.summary, /762 files changed/);
    assert.ok(Buffer.byteLength(review.text) < 1024);
    assert.ok(manifest.indexPages > 1);
    const patch = await readPages(review.directory, manifest.patchPages, "patch", ".diff");
    assert.ok(patch.every((page) => page.length <= 16 * 1024));
    assert.ok(patch.every((page) => !page.toString("utf8").includes("\uFFFD")));
    assert.equal(Buffer.concat(patch).toString("utf8"), expected);
    const index = await readPages(review.directory, manifest.indexPages, "index", ".txt");
    assert.ok(index.every((page) => page.length <= 32 * 1024));
    const indexed = Buffer.concat(index).toString("utf8").trimEnd().split("\n");
    const headers = indexed.map((entry) => {
      const tab = entry.indexOf("\t");
      const page = patch[Number(entry.slice(0, tab)) - 1];
      const header = entry.slice(tab + 1);
      assert.ok(page?.toString("utf8").includes(header + "\n"));
      return header;
    });
    assert.deepEqual(headers, expected.match(/^diff --git .*$/gm));
    assert.ok(headers.includes("diff --git a/archive-0749 b/archive-0749"));
    assert.ok(headers.includes("diff --git a/z-long.txt b/z-long.txt"));
    assert.match(expected, /Binary files .* differ/);
    assert.match(expected, /rename to "release\\nnotes"/);
  });
});

it("indexes the full Git header of a long escaped rename at its first patch page", async () => {
  await repository(async (dir, git) => {
    await git("config", "core.quotePath", "true");
    await git("config", "diff.renames", "true");
    const oldDirectory = Array(12).fill("旧".repeat(70)).join("/");
    const newDirectory = Array(12).fill("新".repeat(70)).join("/");
    const oldPath = oldDirectory + "/old-release.txt";
    const newPath = newDirectory + "/new-release.txt";
    // Exercise real Git quoting without needing a 2.5 KiB filesystem path on macOS.
    await writeFile(join(dir, "content"), "unchanged rename\n");
    const blob = (await git("hash-object", "-w", "content")).trim();
    await git("update-index", "--add", "--cacheinfo", "100644", blob, oldPath);
    await git("commit", "-qm", "base");
    const base = (await git("rev-parse", "HEAD")).trim();
    await git("read-tree", "--empty");
    await git("update-index", "--add", "--cacheinfo", "100644", blob, newPath);
    await writeFile(join(dir, "large.txt"), "release notes\n".repeat(6000));
    await git("add", "large.txt");
    await git("commit", "-qm", "release");
    const head = (await git("rev-parse", "HEAD")).trim();
    const expected = await git("diff", base, head, "--");
    const header = /^diff --git .*old-release\.txt.*new-release\.txt.*$/m.exec(expected)?.[0];
    assert.ok(header);
    assert.ok(Buffer.byteLength(header) > 16 * 1024);
    assert.ok(Buffer.byteLength(header.slice(0, header.indexOf("new-release.txt"))) > 16 * 1024);

    const review = await prepareReview(dir, base, head, new AbortController().signal);
    assert.ok(review.directory);
    const manifest = JSON.parse(review.text);
    const index = await readPages(review.directory, manifest.indexPages, "index", ".txt");
    assert.ok(index.every((page) => page.length <= 32 * 1024));
    const entry = Buffer.concat(index)
      .toString("utf8")
      .split("\n")
      .find((line) => line.includes("new-release.txt"));
    assert.ok(entry);
    const tab = entry.indexOf("\t");
    assert.equal(entry.slice(tab + 1), header);
    const patch = await readPages(review.directory, manifest.patchPages, "patch", ".diff");
    const page = Number(entry.slice(0, tab)) - 1;
    assert.ok(patch[page]?.toString("utf8").startsWith("diff --git "));
    const titlePages = Buffer.concat(patch.slice(page, page + 2)).toString("utf8");
    assert.ok(titlePages.startsWith(header + "\n"));
    assert.equal(Buffer.concat(patch).toString("utf8"), expected);
  });
});
