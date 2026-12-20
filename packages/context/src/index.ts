import type { Comment, Issue, Snapshot } from "./snapshot.js";
export type * from "./snapshot.js";

/** A section is addressable even when two repositories use the same local ID. */
export type SectionRef = readonly [
  source: string,
  repository: string,
  kind: Snapshot["kind"],
  id: string,
  ...path: string[],
];

export interface Section {
  readonly ref: SectionRef;
  readonly data: Readonly<Record<string, string | number | boolean | null | readonly string[]>>;
}

export interface ManifestEntry {
  readonly ref: SectionRef;
  readonly digest: string;
}

export interface Context {
  readonly sections: readonly Section[];
  readonly text: string;
  readonly bytes: number;
  readonly revision: string;
  readonly manifest: readonly ManifestEntry[];
}

export class ContextTooLarge extends Error {
  constructor(
    readonly bytes: number,
    readonly maxBytes: number,
  ) {
    super(`Context needs ${bytes} UTF-8 bytes, exceeding the limit of ${maxBytes}`);
    this.name = "ContextTooLarge";
  }
}

function reference(item: Snapshot): SectionRef {
  return [item.source, item.repository, item.kind, item.id];
}

function discussion({ author, visibility, body }: Comment) {
  // Pick fields explicitly. Raw bodies can still be present after a visibility change.
  return visibility === "visible" ? { author, visibility, body } : { author, visibility };
}

function workItem(item: Snapshot, linked = false): Section[] {
  const ref = reference(item);
  const { title, state } = item;
  const address = item.displayId === undefined ? {} : { displayId: item.displayId };
  if (linked && state === "closed") return [{ ref, data: { ...address, title, state } }];
  const data = {
    ...address,
    title,
    state,
    author: item.author,
    labels: [...new Set(item.labels)].sort(),
    assignees: [...new Set(item.assignees)].sort(),
    ...(item.kind === "pull_request" ? { base: item.base, head: item.head } : {}),
    body: item.body,
  };
  const sections: Section[] = [{ ref, data }];
  for (const comment of item.comments) {
    sections.push({ ref: [...ref, "comment", comment.id], data: discussion(comment) });
  }
  return sections;
}

function project(snapshot: Snapshot): Section[] {
  if (snapshot.kind === "issue") return workItem(snapshot);
  const sections: Section[] = [];
  for (const issue of snapshot.issues.toSorted(compareIssues)) {
    sections.push(...workItem(issue, true));
  }
  sections.push(...workItem(snapshot));
  const ref = reference(snapshot);
  for (const review of snapshot.reviews) {
    sections.push({
      ref: [...ref, "review", review.id],
      data: { ...discussion(review), decision: review.decision },
    });
  }
  for (const thread of snapshot.threads) {
    const { id, path, line, resolved, collapsed, outdated } = thread;
    const location: SectionRef = [...ref, "thread", id];
    sections.push({ ref: location, data: { path, line, resolved, collapsed, outdated } });
    if (resolved || collapsed) continue;
    for (const comment of thread.comments) {
      sections.push({ ref: [...location, "comment", comment.id], data: discussion(comment) });
    }
  }
  return sections;
}

function compareIssues(a: Issue, b: Issue) {
  const left = JSON.stringify(reference(a));
  const right = JSON.stringify(reference(b));
  return left < right ? -1 : left > right ? 1 : 0;
}

const utf8 = new TextEncoder();

async function digest(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("");
}

/** Accepts a complete, normalized snapshot. Output is data, never execution authority. */
export async function buildContext(
  snapshot: Snapshot,
  { maxBytes }: { maxBytes: number },
): Promise<Context> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new RangeError("Invalid maxBytes");
  const sections = project(snapshot);
  const seen = new Set<string>();
  const rows = sections.map((section) => {
    const key = JSON.stringify(section.ref);
    if (seen.has(key)) throw new Error(`Duplicate section: ${key}`);
    seen.add(key);
    return JSON.stringify(section);
  });
  const text = rows.join("\n");
  const encoded = utf8.encode(text);
  if (encoded.length > maxBytes) throw new ContextTooLarge(encoded.length, maxBytes);
  const manifest = await Promise.all(
    sections.map(async ({ ref }, index) => ({
      ref,
      digest: await digest(utf8.encode(rows[index])),
    })),
  );
  return { sections, text, bytes: encoded.length, revision: await digest(encoded), manifest };
}

/** Compares visible sections only. Losing a section does not prove deletion upstream. */
export function compareContext(
  previous: readonly ManifestEntry[],
  current: readonly ManifestEntry[],
) {
  const before = new Map(previous.map((entry) => [JSON.stringify(entry.ref), entry]));
  const added: SectionRef[] = [];
  const changed: SectionRef[] = [];
  const retained = new Set<string>();
  for (const { ref, digest } of current) {
    const key = JSON.stringify(ref);
    const old = before.get(key);
    if (!old) {
      added.push(ref);
      continue;
    }
    retained.add(key);
    if (old.digest !== digest) changed.push(ref);
  }
  const original = [...before.keys()].filter((key) => retained.has(key));
  return {
    added,
    changed,
    removed: [...before].filter(([key]) => !retained.has(key)).map(([, entry]) => entry.ref),
    reordered: [...retained].some((key, index) => key !== original[index]),
  };
}
