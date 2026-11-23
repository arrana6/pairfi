import { cn } from "@/lib/utils";
import {
  COVERAGE_DETAIL,
  COVERAGE_LABEL,
  FRESHNESS_DETAIL,
  FRESHNESS_LABEL,
  formatAge,
  type CoverageNote,
  type FreshnessStatus,
} from "./freshness";

export type FreshnessPillProps = {
  status: FreshnessStatus;
  /** Seconds since PairFi last observed the data. Ignored for status "unknown" (an unknown age is never shown as 0s). */
  ageSeconds?: number | null;
  /** How complete the data is within its stated scope. Omit to hide the coverage segment. */
  coverage?: CoverageNote | null;
  /** Override the headline ("Fresh"/"Stale"/"Freshness unknown"). */
  label?: string;
  /** Full tooltip. When set, replaces the default age + freshness + coverage sentence. */
  detail?: string;
  /** Dot + age only — for dense screener pair sublines. Full detail stays in the tooltip. */
  compact?: boolean;
  className?: string;
};

const DOT: Record<FreshnessStatus, string> = {
  fresh: "bg-pf-accent",
  stale: "bg-pf-warn",
  unknown: "border border-pf-na bg-transparent",
};

/**
 * Compact pill: freshness (fresh | stale | unknown) with the age, plus an optional coverage note
 * (complete | partial | unavailable | unknown). Coverage always speaks about PairFi's indexed scope, never the whole chain.
 * State is carried by text and the dot shape, not by color alone.
 */
export function FreshnessPill({
  status,
  ageSeconds,
  coverage,
  label,
  detail: detailOverride,
  compact = false,
  className,
}: FreshnessPillProps) {
  const age = status === "unknown" ? null : formatAge(ageSeconds);
  const headline = label ?? FRESHNESS_LABEL[status];
  const detail = detailOverride ?? [
    age ? `Data is ${age} old.` : null,
    FRESHNESS_DETAIL[status],
    coverage ? COVERAGE_DETAIL[coverage] : null,
  ]
    .filter(Boolean)
    .join(" ");
  if (compact) {
    return (
      <span
        className={cn("pf-terminal inline-flex shrink-0 items-center gap-1 text-pf-fg-3", className)}
        data-freshness={status}
        data-coverage={coverage ?? undefined}
        data-compact=""
        title={detail}
      >
        <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", DOT[status])} />
        {age ? <span className="font-mono tabular-nums pf-t-micro">{age}</span> : null}
        <span className="sr-only">{headline}{coverage ? `, ${COVERAGE_LABEL[coverage]}` : ""}</span>
      </span>
    );
  }
  return (
    <span
      className={cn(
        "pf-terminal pf-t-xs inline-flex max-w-full items-center gap-1.5 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 py-0.5 text-pf-fg-2",
        className,
      )}
      data-freshness={status}
      data-coverage={coverage ?? undefined}
      title={detail}
    >
      <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", DOT[status])} />
      <span className="font-medium text-pf-fg-1">{headline}</span>
      {age ? <span className="font-mono tabular-nums">{age}</span> : null}
      {coverage ? (
        <>
          <span aria-hidden="true" className="h-3 w-px shrink-0 bg-pf-line-strong" />
          <span className="min-w-0 truncate">{COVERAGE_LABEL[coverage]}</span>
        </>
      ) : null}
    </span>
  );
}
