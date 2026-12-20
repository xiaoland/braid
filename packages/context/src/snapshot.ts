/** Stable, opaque identifiers supplied by the source adapter. */
export interface Identity {
  readonly source: string;
  readonly repository: string;
  readonly id: string;
}

/** The adapter normalizes markup and supplies discussion in reading order. */
export type Comment = {
  readonly id: string;
  readonly author: string | null;
} & (
  | { readonly visibility: "visible"; readonly body: string }
  | { readonly visibility: "hidden" | "deleted"; readonly body?: string }
);

export type Review = Comment & {
  readonly decision: string;
};

export interface Thread {
  readonly id: string;
  readonly path: string;
  readonly line: number | null;
  readonly resolved: boolean;
  readonly collapsed: boolean;
  readonly outdated: boolean;
  readonly comments: readonly Comment[];
}

interface WorkItem extends Identity {
  /** Human-readable address, when the source uses a different stable internal ID. */
  readonly displayId?: string;
  readonly title: string;
  readonly body: string;
  readonly author: string | null;
  readonly labels: readonly string[];
  readonly assignees: readonly string[];
  readonly comments: readonly Comment[];
}

export interface Issue extends WorkItem {
  readonly kind: "issue";
  readonly state: "open" | "closed";
}

export interface PullRequest extends WorkItem {
  readonly kind: "pull_request";
  readonly state: "draft" | "open" | "closed" | "merged";
  readonly base: string;
  readonly head: string;
  readonly issues: readonly Issue[];
  readonly reviews: readonly Review[];
  readonly threads: readonly Thread[];
}

export type Snapshot = Issue | PullRequest;
