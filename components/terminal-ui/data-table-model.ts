/**
 * Pure column rules for DataTable. Kept separate so they can be tested without rendering.
 */

/** What a column does in the compact two-line row used on narrow containers. */
export type MobileRole = "primary" | "value" | "secondary" | "hidden";

/** 1 = always shown. Higher numbers are hidden first as the container narrows (see app/globals.css, .pf-dt). */
export type ColumnPriority = 1 | 2 | 3 | 4 | 5 | 6;

export type ColumnLike = {
  id: string;
  numeric?: boolean;
  mobile?: MobileRole;
  rowHeader?: boolean;
};

/**
 * Compact-row roles per column id.
 *  - an explicit `mobile` always wins;
 *  - otherwise the first column without an explicit role is "primary" (left, grows);
 *  - and the first numeric column without an explicit role is "value" (right, line 1);
 *  - every remaining column is "hidden" unless it opted in with `mobile: "secondary"` (line 2, small, labelled).
 */
export function resolveMobileRoles(columns: readonly ColumnLike[]): Record<string, MobileRole> {
  const roles: Record<string, MobileRole> = {};
  for (const column of columns) roles[column.id] = column.mobile ?? "hidden";

  const free = columns.filter((column) => column.mobile === undefined);
  const hasPrimary = columns.some((column) => column.mobile === "primary");
  const hasValue = columns.some((column) => column.mobile === "value");

  if (!hasPrimary && free.length > 0) roles[free[0].id] = "primary";
  if (!hasValue) {
    const value = free.find((column) => column.numeric && roles[column.id] !== "primary");
    if (value) roles[value.id] = "value";
  }
  return roles;
}

/** Id of the column whose cells are row headers (and that hosts the row link): the explicit one, else the first. */
export function resolveRowHeaderId(columns: readonly ColumnLike[]): string | null {
  const explicit = columns.find((column) => column.rowHeader);
  return (explicit ?? columns[0])?.id ?? null;
}

/** Clamp to 1..6. Anything invalid is priority 1 (always visible), so a typo never hides data. */
export function resolvePriority(priority: number | undefined): ColumnPriority {
  if (typeof priority !== "number" || !Number.isFinite(priority)) return 1;
  const rounded = Math.round(priority);
  if (rounded < 1) return 1;
  if (rounded > 6) return 6;
  return rounded as ColumnPriority;
}

const SAFE_LENGTH = /^-?\d+(?:\.\d+)?(?:rem|em|px|ch|%|vw|vh|dvh|svh|lvh)$/;
// calc(...) / var(...) built from letters, digits and arithmetic only: no quotes, semicolons, urls or braces.
const SAFE_FUNCTION = /^(?:calc|var)\([a-z0-9%+\-*/(). ,]+\)$/i;

/**
 * A length the table may put into inline style (column width, max height, sticky offset).
 * Anything else is ignored: a column stays flexible, a table stays uncapped.
 */
export function sanitizeCssLength(value: string | undefined | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "0") return trimmed;
  return SAFE_LENGTH.test(trimmed) || SAFE_FUNCTION.test(trimmed) ? trimmed : null;
}

/** CSS `flex` shorthand for a column: fixed when a safe width is given, otherwise flexible (equal share, can shrink to 0). */
export function columnFlexValue(width: string | undefined | null): string {
  const safe = sanitizeCssLength(width);
  return safe ? `0 0 ${safe}` : "1 1 0";
}
