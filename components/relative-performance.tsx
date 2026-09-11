import { formatPercent, trendClass } from "@/lib/format";
import { RELATIVE_FORMULA, type RelativeLegs } from "@/lib/product/relative";
import { RELATIVE_FORMULA_PREVIEW } from "@/lib/product/catalog";
import { cn } from "@/lib/utils";

export function RelativePerformanceBlock({
  tokenSymbol,
  quoteSymbol,
  legs,
  periodLabel = "24H",
  compact = false,
  stack = false,
  className,
}: {
  tokenSymbol: string;
  quoteSymbol: string;
  legs: RelativeLegs;
  periodLabel?: string;
  compact?: boolean;
  stack?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("rounded-md border bg-card", compact ? "p-2.5" : "p-3", className)}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="kicker">Relative performance</p>
          <p className={cn("mt-1 text-muted-foreground", compact ? "text-[10px] leading-snug" : "text-[11px]")}>{RELATIVE_FORMULA}</p>
        </div>
        <span className="shrink-0 text-[10px] uppercase tracking-wider text-muted-foreground">{periodLabel}</span>
      </div>
      <div className={cn("mt-3 grid", stack ? "grid-cols-1 gap-2" : "grid-cols-3", !stack && (compact ? "gap-1.5" : "gap-2"))}>
        <Leg label={tokenSymbol} value={legs.tokenReturn} />
        <Leg label={quoteSymbol} value={legs.quoteReturn} />
        <Leg label="Relative" value={legs.relativeReturn} highlight />
      </div>
    </div>
  );
}

function Leg({ label, value, highlight }: { label: string; value: number | null; highlight?: boolean }) {
  return (
    <div className={cn("rounded-md border px-2 py-2 text-center", highlight && "border-primary/35 bg-primary/10")}>
      <p className="truncate text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={cn("tabular mt-1 font-semibold", highlight ? "text-base" : "text-sm", trendClass(value))}>
        {value === null ? "—" : formatPercent(value, 1)}
      </p>
    </div>
  );
}

/** Labeled formula preview. Never treated as a live market. */
export function RelativeFormulaPreview({ className }: { className?: string }) {
  const p = RELATIVE_FORMULA_PREVIEW;
  return (
    <div className={cn("rounded-md border border-dashed bg-card/60 p-4", className)}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="kicker">{p.label}</p>
          <p className="mt-1 text-sm font-medium">{RELATIVE_FORMULA}</p>
        </div>
        <span className="rounded border px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">Not live data</span>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2">
        <Leg label={p.token.symbol} value={p.token.returnPct} />
        <Leg label={p.quote.symbol} value={p.quote.returnPct} />
        <Leg label="Relative" value={p.relativePct} highlight />
      </div>
      <p className="mt-3 text-[11px] text-muted-foreground">{p.disclaimer}</p>
    </div>
  );
}
