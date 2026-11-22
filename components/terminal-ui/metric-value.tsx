import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { UnavailableValue } from "./unavailable-value";
import { isUnavailable } from "./values";

export type MetricSize = "sm" | "md" | "lg" | "xl";
export type MetricTone = "default" | "muted" | "up" | "down" | "accent";

export type MetricValueProps = {
  /**
   * Already-formatted value (use lib/format helpers). null, undefined, NaN, "", "—", "NaN" and booleans render as an
   * unavailable dash. A measured 0 / "0" renders as a real zero. React nodes are rendered as given.
   */
  value: ReactNode;
  prefix?: ReactNode;
  suffix?: ReactNode;
  /** Why the value is missing (tooltip). */
  reason?: string | null;
  size?: MetricSize;
  tone?: MetricTone;
  /** Opt-in update flash. Pass the direction of the last update; change `flashKey` to replay it. */
  flash?: "up" | "down" | null;
  flashKey?: string | number;
  className?: string;
};

// Sizes are `pf-t-*` classes, not `text-*`: the `cn` merge helper treats an unknown `text-<x>` as a COLOR and would
// silently drop it when a `text-pf-*` color sits next to it.
const SIZE: Record<MetricSize, string> = {
  sm: "pf-t-sm",
  md: "pf-t-base",
  lg: "pf-t-lg font-medium",
  xl: "pf-t-xl font-medium",
};

const TONE: Record<MetricTone, string> = {
  default: "text-pf-fg-1",
  muted: "text-pf-fg-2",
  up: "text-pf-up",
  down: "text-pf-down",
  accent: "text-pf-accent",
};

/** One number in mono tabular figures, unavailable-aware. The building block of StatStrip and table cells. */
export function MetricValue({ value, prefix, suffix, reason, size = "md", tone = "default", flash, flashKey, className }: MetricValueProps) {
  if (isUnavailable(value)) {
    return <UnavailableValue reason={reason} className={cn(SIZE[size], className)} />;
  }
  return (
    <span
      key={flashKey}
      className={cn("pf-terminal pf-flash font-mono tabular-nums whitespace-nowrap", SIZE[size], TONE[tone], className)}
      data-flash={flash ?? undefined}
    >
      {prefix}
      {value}
      {suffix}
    </span>
  );
}
