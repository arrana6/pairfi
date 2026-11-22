/**
 * Controlled-sort helpers for DataTable. Pure: the table never sorts data itself, it only reports intent.
 */

export type SortDirection = "asc" | "desc";
export type ActiveSort = { columnId: string; direction: SortDirection };
/** `null`/`undefined` means "no column sorted by the table" (the data keeps its own default order). */
export type SortState = ActiveSort | null | undefined;

/**
 * Next sort after the user activates a header.
 * - Another column: start at `firstDirection` (numeric columns usually start "desc").
 * - Same column: flip direction.
 */
export function nextSort(current: SortState, columnId: string, firstDirection: SortDirection = "desc"): ActiveSort {
  if (current && current.columnId === columnId) {
    return { columnId, direction: current.direction === "asc" ? "desc" : "asc" };
  }
  return { columnId, direction: firstDirection };
}

/** Value for the `aria-sort` attribute of a column header. `undefined` for columns that are not sortable. */
export function ariaSortFor(sortable: boolean, columnId: string, current: SortState): "ascending" | "descending" | "none" | undefined {
  if (!sortable) return undefined;
  if (current && current.columnId === columnId) return current.direction === "asc" ? "ascending" : "descending";
  return "none";
}
