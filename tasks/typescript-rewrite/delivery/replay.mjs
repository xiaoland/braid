import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
const src = pathToFileURL(
  resolve(
    process.env.BRAID_SOURCE || resolve(import.meta.dirname, "../../.."),
    "packages/cli/src/",
  ) + "/",
);
const { checkout } = await import(new URL("workspace.ts", src));
const { prepareReview } = await import(new URL("review-material.ts", src));
const pi = process.argv.includes("--pi");
const runModel = process.argv.includes("--review");
for (const number of [135, 136, 137]) {
  const { text, sections, bytes } = JSON.parse(readFileSync("pr" + number + ".json"));
  const { head, base, displayId } = sections[0].data;
  assert.equal(displayId, "xiaoland/Xenix#" + number);
  const intent = {
    repository: displayId.split("#")[0],
    number,
    head,
    base,
    event: "review_requested",
  };
  const work = {
    intent,
    text,
    gitToken: "",
    agent: {
      name: "reviewer",
      runtime: pi ? "pi" : "codex",
      model: pi ? "openai/gpt-6.2-sol" : "gpt-6.2-sol",
      instructions:
        "你是独立代码评审员。请核查本次 Windows 发版的核心需求，关注按需组件的安装、校验和首次下载的回归风险。引用真实差异和代码位置，指出实际抽查范围以及不能判断的部分。用中文，精炼作答。不要访问外网。" +
        (pi
          ? "请在抽查范围中报告实际打开的索引与补丁页号，分别说明发布脚本和组件运行时各一处改动。"
          : ""),
    },
  };
  const signal = AbortSignal.timeout(600000);
  const cwd = resolve("verified-" + number);
  function git(...args) {
    return execFileSync("git", args, {
      cwd,
      maxBuffer: 24 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        LANG: "C",
      },
    });
  }
  let material;
  if (process.argv.includes("--reuse")) {
    material = await prepareReview(cwd, base, head, signal);
  } else {
    mkdirSync(cwd);
    material = await checkout(cwd, work, signal);
  }
  const m = JSON.parse(material.text);
  assert.equal(git("rev-parse", "HEAD").toString().trim(), head);
  assert.equal(m.base, base);
  assert.equal(m.head, head);
  const diff = git("diff", "--no-ext-diff", "--no-textconv", base + "..." + head, "--");
  const headers = diff.toString().match(/^diff --git .*$/gm);
  const pages = (count, prefix, ext) =>
    Array.from({ length: count }, (_, i) =>
      readFileSync(join(material.directory, prefix + (i + 1) + ext)),
    );
  try {
    if (material.directory) {
      const patch = pages(m.patchPages, "patch-", ".diff");
      assert(patch.every((p) => p.length <= 16384));
      assert(Buffer.concat(patch).equals(diff));
      const index = Buffer.concat(pages(m.indexPages, "index-", ".txt"))
        .toString()
        .trimEnd()
        .split("\n");
      assert.equal(index.length, headers.length);
      for (const [n, line] of index.entries()) {
        const [num, ...rest] = line.split("\t");
        assert.equal(rest.join("\t"), headers[n]);
        assert(patch[Number(num) - 1].includes(headers[n] + "\n"));
      }
    } else assert(Buffer.from(m.diff).equals(diff));
    assert(Buffer.byteLength(material.text) <= 65536);
    console.log(
      JSON.stringify({
        number,
        base,
        head,
        mergeBase: m.mergeBase,
        contextBytes: bytes,
        reviewBytes: Buffer.byteLength(material.text),
        diffBytes: diff.length,
        files: headers.length,
        mode: m.diff ? "inline" : "paged",
        patchPages: m.patchPages,
        indexPages: m.indexPages,
        byteEqual: true,
      }),
    );
    if (number === 136 && runModel) {
      const { generate } = await import(new URL("worker.ts", src));
      const home = mkdtempSync(resolve("private-session-"));
      try {
        const review = await generate(work, cwd, home, signal, material);
        assert(review.length > 50);
        writeFileSync(pi ? "pi-review-136.md" : "review-136.md", review, { mode: 0o600 });
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    }
  } finally {
    if (material.directory) rmSync(material.directory, { recursive: true, force: true });
  }
}
