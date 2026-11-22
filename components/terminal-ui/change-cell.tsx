import { cn } from "@/lib/utils";
import { UnavailableValue } from "./unavailable-value";
import { formatChange, type ChangeDirection } from "./values";

export type ChangeCellProps = {
  /** Percent points: 12.5 means +12.50%. null/undefined/NaN/"" render as an unavailable dash, never as 0. */
  value: number | string | null | undefined;
  /** Decimals below 1,000%. Default 2. */
  digits?: number;
  /** Why the value is missing (tooltip). Say what is needed, e.g. "Needs 24h of history". */
  reason?: string | null;
  /** Opt-in update flash. Pass the direction of the last update; change `flashKey` to replay it. */
  flash?: "up" | "down" | null;
  flashKey?: string | number;
  className?: string;
};

const TONE: Record<ChangeDirection, string> = {
  up: "text-pf-up",
  down: "text-pf-down",
  flat: "text-pf-flat",
};

function Arrow({ direction }: { direction: ChangeDirection }) {
  // Flat keeps an empty slot of the same width so signed numbers stay aligned in a column.
  if (direction === "flat") return <span aria-hidden="true" className="inline-block size-2 shrink-0" />;
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 8 8" className="size-2 shrink-0 fill-current">
      <path d={direction === "up" ? "M4 1 7.5 7h-7z" : "M4 7 .5 1h7z"} />
    </svg>
  );
}

/**
 * Percent change with sign AND arrow (never color alone). Up: "▲ +12.34%". Down: "▼ -5.20%".
 * A measured zero is flat "0.00%". Missing data is an unavailable dash.
 */
export function ChangeCell({ value, digits = 2, reason, flash, flashKey, className }: ChangeCellProps) {
  const change = formatChange(value, digits);
  if (!change) {
    return <UnavailableValue reason={reason ?? "No change reported for this period."} className={className} />;
  }
  return (
    <span
      key={flashKey}
      className={cn("pf-terminal pf-flash inline-flex items-center gap-1 font-mono tabular-nums whitespace-nowrap", TONE[change.direction], className)}
      data-direction={change.direction}
      data-flash={flash ?? undefined}
    >
      <Arrow direction={change.direction} />
      <span>{change.text}</span>
    </span>
  );
}
