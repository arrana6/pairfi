import { useId } from "react";
import { cn } from "@/lib/utils";
import { UNAVAILABLE_GLYPH, reasonOrDefault } from "./values";

export type UnavailableValueProps = {
  /** Why the value is missing. Shown as a tooltip and exposed to assistive tech as the description. */
  reason?: string | null;
  /** Make the dash focusable so keyboard and touch users can read the reason. Off by default (no extra tab stops in tables). */
  focusable?: boolean;
  className?: string;
};

/**
 * A muted dash with a dotted underline and a reason tooltip, for a value DEXOMO does not have.
 * Accessible name is "unavailable"; the reason is the accessible description. It is never "0".
 */
export function UnavailableValue({ reason, focusable = false, className }: UnavailableValueProps) {
  const descriptionId = useId();
  const text = reasonOrDefault(reason);
  return (
    <span
      className={cn("pf-terminal pf-na", className)}
      role="img"
      aria-label="unavailable"
      aria-describedby={descriptionId}
      data-reason={text}
      data-unavailable=""
      tabIndex={focusable ? 0 : undefined}
    >
      <span aria-hidden="true">{UNAVAILABLE_GLYPH}</span>
      <span id={descriptionId} hidden>
        {text}
      </span>
    </span>
  );
}
