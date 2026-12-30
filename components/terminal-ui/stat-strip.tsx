import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { MetricValue, type MetricTone, type MetricValueProps } from "./metric-value";
import { presentNode } from "./values";

export type Stat = {
  id?: string;
  label: ReactNode;
  /** Formatted value; unavailable-aware (see MetricValue). */
  value: MetricValueProps["value"];
  /** Small line under the value: unit, window, source or a ChangeCell. */
  sub?: ReactNode;
  /** Tooltip reason when `value` is unavailable. */
  reason?: string | null;
  tone?: MetricTone;
};

export type StatStripProps = {
  items: readonly Stat[];
  /** Accessible name for the group, for example "Market stats". */
  label?: string;
  /** Max columns on wide containers (items wrap to 2 columns on narrow ones). Default 6. */
  columns?: number;
  className?: string;
};

/** Which container breakpoints (sm = 2 columns, md = up to 3, lg = all) start a new row at this index: hides the left rule there. */
function firstInRow(index: number, colsSm: number, colsMd: number, colsLg: number): string | undefined {
  const tokens: string[] = [];
  if (index % colsSm === 0) tokens.push("sm");
  if (index % colsMd === 0) tokens.push("md");
  if (index % colsLg === 0) tokens.push("lg");
  return tokens.length ? tokens.join(" ") : undefined;
}

/**
 * Hairline-separated strip of label / value / sub-label stats (a `dl`), not a row of cards.
 * Columns follow the container width: 2 on phones, up to 3 on medium, up to `columns` on wide layouts.
 */
export function StatStrip({ items, label, columns = 6, className }: StatStripProps) {
  const cols = Math.max(1, Math.min(items.length || 1, Math.floor(columns) || 1));
  const colsSm = Math.min(cols, 2);
  const colsMd = Math.min(cols, 3);
  const strip = (
    <div className={cn("pf-terminal pf-stats-wrap", className)}>
      <dl
        className="pf-stats"
        style={{ "--pf-stat-cols": cols, "--pf-stat-cols-md": colsMd, "--pf-stat-cols-sm": colsSm } as CSSProperties}
      >
        {items.map((item, index) => {
          const sub = presentNode(item.sub);
          return (
            <div key={item.id ?? index} className="pf-stat" data-first={firstInRow(index, colsSm, colsMd, cols)}>
              <dt className="pf-stat-label">{item.label}</dt>
              <dd className="pf-stat-value">
                <MetricValue value={item.value} reason={item.reason} tone={item.tone} size="lg" />
              </dd>
              {sub !== null ? <dd className="pf-stat-sub">{sub}</dd> : null}
            </div>
          );
        })}
      </dl>
    </div>
  );
  return label ? (
    <div role="group" aria-label={label}>
      {strip}
    </div>
  ) : (
    strip
  );
}
