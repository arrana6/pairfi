import type { ReactNode } from "react";
import { CloudOff, Inbox, Radar } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { presentNode } from "./values";

/**
 * Honest-state primitives. Rules baked into the copy:
 *  - never claim full-chain coverage ("nothing here" means "nothing PairFi has indexed", not "nothing exists");
 *  - never blame a local database or an operator setup the visitor cannot act on;
 *  - never fill a gap with a made-up value: an unavailable state shows no numbers at all.
 */

type StateShellProps = {
  icon: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Extra detail line, for example a cause or a window ("Last attempt 30s ago"). */
  detail?: ReactNode;
  /** Call to action slot (a link or button). */
  action?: ReactNode;
  role: "status" | "alert";
  tone: "neutral" | "warn";
  compact?: boolean;
  className?: string;
};

function StateShell({ icon, title, description: rawDescription, detail: rawDetail, action, role, tone, compact, className }: StateShellProps) {
  const description = presentNode(rawDescription);
  const detail = presentNode(rawDetail);
  return (
    <div
      role={role}
      data-state-tone={tone}
      className={cn(
        "pf-terminal flex min-w-0 flex-col items-center justify-center gap-1.5 text-center",
        compact ? "px-4 py-6" : "px-4 py-12",
        className,
      )}
    >
      <span aria-hidden="true" className={cn("mb-1 flex size-8 items-center justify-center rounded-[var(--pf-radius)] border", tone === "warn" ? "border-pf-warn/40 text-pf-warn" : "border-pf-line-strong text-pf-fg-3")}>
        {icon}
      </span>
      <p className="pf-t-base m-0 font-medium text-pf-fg-1">{title}</p>
      {description ? <p className="pf-t-sm m-0 max-w-[46ch] text-pf-fg-2">{description}</p> : null}
      {detail ? <p className="pf-t-xs m-0 max-w-[52ch] text-pf-fg-3">{detail}</p> : null}
      {action ? <div className="mt-2 flex flex-wrap items-center justify-center gap-2">{action}</div> : null}
    </div>
  );
}

export type EmptyStateProps = {
  /** What is empty, in the user's terms: "No pools match these filters". */
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  compact?: boolean;
  className?: string;
};

/** A real, successful empty result (the query ran, nothing matched). role="status". */
export function EmptyState({ title, description, action, icon, compact, className }: EmptyStateProps) {
  return (
    <StateShell
      role="status"
      tone="neutral"
      title={title}
      description={description}
      action={action}
      icon={icon ?? <Inbox className="size-4" />}
      compact={compact}
      className={className}
    />
  );
}

export type IndexingStateProps = {
  /** What is being indexed ("Robinhood Chain pools"). Renders as "PairFi is still indexing <scope>". */
  scope?: string;
  title?: ReactNode;
  description?: ReactNode;
  /** Slot for a FreshnessPill or last-indexed note. */
  detail?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
};

const INDEXING_DESCRIPTION =
  "Markets appear here as soon as they are indexed. An empty list means not indexed yet, not that none exist.";

/** Data is not there yet because indexing is still catching up. Says so plainly; never implies full coverage. role="status". */
export function IndexingState({ scope, title, description, detail, action, compact, className }: IndexingStateProps) {
  return (
    <StateShell
      role="status"
      tone="neutral"
      title={title ?? (scope ? `PairFi is still indexing ${scope}` : "PairFi is still indexing")}
      description={description ?? INDEXING_DESCRIPTION}
      detail={detail}
      action={action}
      icon={<Radar className="size-4" />}
      compact={compact}
      className={className}
    />
  );
}

export type UnavailableStateProps = {
  title?: ReactNode;
  description?: ReactNode;
  /** Optional cause shown small ("Upstream returned 503"). Keep it factual. */
  detail?: ReactNode;
  /** Retry slot: pass a Button or link. The state itself carries no handler, so it stays server-compatible. */
  retry?: ReactNode;
  compact?: boolean;
  className?: string;
};

const UNAVAILABLE_DESCRIPTION = "PairFi could not load this data right now. No numbers are shown instead of guessed ones.";

/** The data could not be loaded. role="alert" so assistive tech announces it. Never renders values. */
export function UnavailableState({ title = "Data unavailable", description, detail, retry, compact, className }: UnavailableStateProps) {
  return (
    <StateShell
      role="alert"
      tone="warn"
      title={title}
      description={description ?? UNAVAILABLE_DESCRIPTION}
      detail={detail}
      action={retry}
      icon={<CloudOff className="size-4" />}
      compact={compact}
      className={className}
    />
  );
}

/**
 * One skeleton bar tuned for the terminal surface (reuses components/ui/skeleton). `width` is any CSS width.
 * Internal building block of LoadingRows and DataTable: not exported from the package index.
 */
export function SkeletonBar({ className, width }: { className?: string; width?: string }) {
  return (
    <Skeleton
      className={cn("pf-skel h-3 rounded-[2px] bg-pf-ink-3", className)}
      style={width ? { width } : undefined}
      aria-hidden="true"
    />
  );
}

// Deterministic widths (no Math.random): server and client render the same markup and tests stay stable.
export const SKELETON_WIDTHS = ["62%", "48%", "74%", "55%", "68%", "42%"] as const;

export type LoadingRowsProps = {
  /** Number of placeholder rows. Default 6. */
  rows?: number;
  /** Screen-reader text. Default "Loading data". */
  label?: string;
  /** Optional visible caption under the rows. */
  caption?: ReactNode;
  className?: string;
};

/**
 * Skeleton lines for a list that is loading. role="status" with `aria-busy`. Placeholder bars carry no numbers and
 * make no claim about coverage or about where the data comes from.
 */
export function LoadingRows({ rows = 6, label = "Loading data", caption, className }: LoadingRowsProps) {
  const count = Math.max(1, Math.min(24, Math.floor(rows) || 1));
  return (
    <div role="status" aria-busy="true" className={cn("pf-terminal flex min-w-0 flex-col", className)}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} aria-hidden="true" className="flex items-center gap-3 border-b border-pf-line px-3 py-3">
          <SkeletonBar className="size-5 shrink-0 rounded-full" />
          <span className="block min-w-0 flex-1">
            <SkeletonBar width={SKELETON_WIDTHS[index % SKELETON_WIDTHS.length]} />
          </span>
          <SkeletonBar className="w-14 shrink-0" />
        </div>
      ))}
      {caption ? <p className="pf-t-xs m-0 px-3 py-2 text-pf-fg-3">{caption}</p> : null}
    </div>
  );
}
