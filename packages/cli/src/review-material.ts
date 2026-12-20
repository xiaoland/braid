import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { git, gitOutput } from "./git.ts";

const inlineLimit = 64 * 1024;
const pageSize = 16 * 1024;
const indexPageSize = 2 * pageSize;
const patchLimit = 128 * 1024 * 1024;

export type ReviewMaterial = { text: string; directory?: string };

// Prefer line boundaries, but keep even a single very long line available in bounded reads.
async function* pages(output: AsyncIterable<Buffer>) {
  let pending = Buffer.alloc(0);
  let total = 0;
  for await (const chunk of output) {
    total += chunk.length;
    if (total > patchLimit) throw new Error("评审补丁超过本地材料上限 128 MiB");
    pending = Buffer.concat([pending, chunk]);
    while (pending.length > pageSize) {
      const newline = pending.lastIndexOf(0x0a, pageSize - 1);
      let end = newline + 1;
      if (!end) {
        end = pageSize;
        while ((pending[end]! & 0xc0) === 0x80 && pageSize - end < 3) end--;
        // Invalid UTF-8 must not prevent paging or change the patch bytes.
        if ((pending[end]! & 0xc0) === 0x80) end = pageSize;
      }
      yield pending.subarray(0, end);
      pending = pending.subarray(end);
    }
  }
  if (pending.length) yield pending;
}

export async function prepareReview(
  cwd: string,
  base: string,
  head: string,
  signal: AbortSignal,
): Promise<ReviewMaterial> {
  const mergeBase = (await git(cwd, ["merge-base", "--", base, head], signal)).trim();
  const diffArgs = [
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--submodule=short",
    "--ignore-submodules=none",
  ];
  const revisions = [mergeBase, head, "--"];
  const prefix = { base, head, mergeBase };
  const inline: Buffer[] = [];
  let inlineBytes = 0;
  let directory: string | undefined;
  let patchPage = 0;
  let indexPage = 0;
  let index = "";
  let indexBytes = 0;
  let startsOnNewLine = true;
  let header: { page: number; text: string } | undefined;

  async function flushIndex(dir: string) {
    if (index) await writeFile(join(dir, "index-" + ++indexPage + ".txt"), index, { signal });
    index = "";
    indexBytes = 0;
  }

  async function addIndexEntry(dir: string, entry: string) {
    const bytes = Buffer.byteLength(entry);
    if (indexBytes + bytes > indexPageSize) await flushIndex(dir);
    index += entry;
    indexBytes += bytes;
  }

  async function store(dir: string, page: Buffer) {
    await writeFile(join(dir, "patch-" + ++patchPage + ".diff"), page, { signal });
    const patch = page.toString("utf8");
    if (header) {
      // Keep both rename paths in one entry when they fit the index page budget.
      const newline = patch.indexOf("\n");
      const fragment = newline === -1 ? patch : patch.slice(0, newline);
      const prefix = header.page + "\t";
      const continued = " [续见索引]\n";
      if (Buffer.byteLength(prefix + header.text + fragment + continued) > indexPageSize) {
        await addIndexEntry(dir, prefix + header.text + continued);
        header.text = "";
      }
      header.text += fragment;
      if (newline !== -1) {
        await addIndexEntry(dir, prefix + header.text + "\n");
        header = undefined;
      }
    }
    for (const match of patch.matchAll(/(?:^|\n)(diff --git [^\n]*)/g)) {
      if (match.index === 0 && match[0].startsWith("diff") && !startsOnNewLine) continue;
      if (match.index + match[0].length === patch.length) {
        header = { page: patchPage, text: match[1]! };
      } else {
        await addIndexEntry(dir, patchPage + "\t" + match[1]! + "\n");
      }
    }
    startsOnNewLine = page[page.length - 1] === 0x0a;
  }

  async function spill() {
    directory = await mkdtemp(join(cwd, "braid-review-"));
    for (const page of inline) await store(directory, page);
    inline.length = 0;
    return directory;
  }

  try {
    for await (const page of pages(
      gitOutput(cwd, [...diffArgs, "--patch", ...revisions], signal),
    )) {
      if (directory) {
        await store(directory, page);
      } else {
        inline.push(page);
        inlineBytes += page.length;
        if (inlineBytes > inlineLimit) await spill();
      }
    }
    signal.throwIfAborted();
    if (!directory) {
      const text = JSON.stringify({ ...prefix, diff: Buffer.concat(inline).toString("utf8") });
      if (Buffer.byteLength(text) <= inlineLimit) return { text };
      directory = await spill();
    }
    if (header) await addIndexEntry(directory, header.page + "\t" + header.text + "\n");
    await flushIndex(directory);
    const summary = (await git(cwd, [...diffArgs, "--shortstat", ...revisions], signal)).trim();
    return {
      directory,
      text: JSON.stringify({
        ...prefix,
        summary,
        directory: basename(directory),
        indexPages: indexPage,
        patchPages: patchPage,
      }),
    };
  } catch (error) {
    if (directory) await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
