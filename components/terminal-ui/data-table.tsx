"use client";

import Link from "next/link";
import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  columnFlexValue,
  resolveMobileRoles,
  resolvePriority,
  resolveRowHeaderId,
  sanitizeCssLength,
  type ColumnPriority,
  type MobileRole,
} from "./data-table-model";
import { ariaSortFor, nextSort, type ActiveSort, type SortDirection, type SortState } from "./sort";
import { EmptyState, SKELETON_WIDTHS, SkeletonBar } from "./states";

export type DataTableColumn<Row> = {
  /** Stable id. Used for sorting (`sort.columnId`) and keys. */
  id: string;
  /** Header content. Plain text is best: it becomes the sort button's name. */
  header: ReactNode;
  /** Plain-text name: aria-label for non-text headers, tooltip, and the small label in compact rows. Defaults to `header` when that is a string. */
  label?: string;
  /** Cell content. Keep it inline (spans): the row-link column is wrapped in a link or button. Use ChangeCell / MetricValue for numbers. */
  cell: (row: Row, index: number) => ReactNode;
  /** Default: "end" for numeric columns, otherwise "start". */
  align?: "start" | "end" | "center";
  /** Mono tabular figures, right aligned. */
  numeric?: boolean;
  /** 1 = always visible. Higher values are hidden first as the container narrows (adaptive layout only). Default 1. */
  priority?: ColumnPriority;
  /** Role in the compact two-line row (narrow containers). Default: first free column "primary", first free numeric column "value", others hidden. */
  mobile?: MobileRole;
  /** Header becomes a sort button (needs `onSortChange` on the table). Default false. */
  sortable?: boolean;
  /** Direction on the first activation. Default "desc" for numeric columns, "asc" otherwise. */
  defaultSortDirection?: SortDirection;
  /** Fixed width as a CSS length ("6rem"). Omit for a flexible column. */
  width?: string;
  className?: string;
  headerClassName?: string;
  /** Cells are row headers and host the row link/button. Default: the first column. */
  rowHeader?: boolean;
};

export type DataTableProps<Row> = {
  /** Accessible name of the table, for example "Robinhood Chain pools". */
  label: string;
  columns: readonly DataTableColumn<Row>[];
  rows: readonly Row[];
  getRowKey: (row: Row, index: number) => string;
  /** Controlled sort state. The table never sorts rows itself. */
  sort?: SortState;
  /** Called with the next sort when a sortable header is activated. Without it no column is sortable. */
  onSortChange?: (next: ActiveSort) => void;
  /** Makes the row a link (a real anchor in the row-header cell; the whole row is clickable). Return null for a non-link row. */
  rowHref?: (row: Row) => string | null | undefined;
  /** Makes the row a button, or runs in addition to a link. */
  onRowClick?: (row: Row) => void;
  /** Accessible name of the row link/button, for example "WETH / USDC, open market". Defaults to the cell text. */
  rowLabel?: (row: Row) => string;
  /** Prefetch row links. Default false (a table can hold hundreds of rows). */
  rowPrefetch?: boolean;
  /** Skeleton rows while there is nothing to show yet. With rows already present it only sets aria-busy and dims them. */
  loading?: boolean;
  loadingRows?: number;
  /** Shown under the header when `rows` is empty. Default: a neutral EmptyState. Pass null to render nothing. */
  empty?: ReactNode;
  /** When set, replaces the whole table (no header, no rows). Pass an UnavailableState. */
  unavailable?: ReactNode;
  density?: "compact" | "comfortable";
  /**
   * "adaptive" (default): columns collapse by `priority`, and narrow containers switch to two-line rows. No horizontal scroll.
   * "scroll": every column stays, the table keeps `minWidth` and scrolls horizontally (use with `stickyFirstColumn`).
   */
  layout?: "adaptive" | "scroll";
  /** Minimum table width in scroll layout. Default "56rem". */
  minWidth?: string;
  /** Header sticks while scrolling. Default true. Needs no scrolling ancestor, or `maxHeight` (contained scroll). */
  stickyHeader?: boolean;
  /** Offset of the sticky header below a sticky page header. Default `var(--pf-header-h, 0px)`; 0 inside `maxHeight`. */
  stickyTop?: string;
  /** Keeps the first column visible while scrolling horizontally. Scroll layout only. */
  stickyFirstColumn?: boolean;
  /** Contained vertical scroll, for example "70dvh". The header sticks inside it regardless of ancestors. */
  maxHeight?: string;
  className?: string;
};

function SortGlyph({ direction }: { direction: SortDirection | null }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 8 10" className="pf-dt-sort-glyph">
      <path d="M4 0 7.5 4h-7z" className={direction === "asc" ? "is-on" : undefined} />
      <path d="M4 10 .5 6h7z" className={direction === "desc" ? "is-on" : undefined} />
    </svg>
  );
}

type RowActionProps = {
  href: string | null;
  label?: string;
  prefetch: boolean;
  onActivate?: () => void;
  children: ReactNode;
};

/** The single focusable element of an interactive row: a real link when there is an href, otherwise a button. */
function RowAction({ href, label, prefetch, onActivate, children }: RowActionProps) {
  if (href) {
    return (
      <Link href={href} prefetch={prefetch} aria-label={label} className="pf-dt-link" data-pf-rowlink="" onClick={onActivate}>
        {children}
      </Link>
    );
  }
  return (
    <button type="button" aria-label={label} className="pf-dt-link" data-pf-rowlink="" onClick={onActivate}>
      {children}
    </button>
  );
}

/** Clicks anywhere on an interactive row activate its link/button (text selection and nested controls are respected). */
function forwardRowClick(event: MouseEvent<HTMLDivElement>) {
  if (event.defaultPrevented || event.button !== 0) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest?.("a, button, input, select, textarea, label, [role='button']")) return;
  if (typeof window !== "undefined" && window.getSelection()?.toString()) return;
  const action = event.currentTarget.querySelector<HTMLElement>("[data-pf-rowlink]");
  if (!action) return;
  action.dispatchEvent(
    new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
    }),
  );
}

/** ArrowUp / ArrowDown / Home / End move focus between row links. Tab keeps its normal order (one stop per row). */
function onBodyKeyDown(event: KeyboardEvent<HTMLDivElement>) {
  const { key } = event;
  if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") return;
  const target = event.target as HTMLElement | null;
  if (!target?.matches?.("[data-pf-rowlink]")) return;
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-pf-rowlink]"));
  const index = items.indexOf(target);
  if (index < 0) return;
  let next = index;
  if (key === "ArrowDown") next = Math.min(items.length - 1, index + 1);
  else if (key === "ArrowUp") next = Math.max(0, index - 1);
  else if (key === "Home") next = 0;
  else next = items.length - 1;
  event.preventDefault();
  items[next]?.focus();
}

function textOf(header: ReactNode): string | undefined {
  return typeof header === "string" ? header : undefined;
}

/**
 * Dense, controlled-sort table for terminal data (screeners, pool lists, trades).
 *
 * Responsive in ONE DOM (no duplicated markup): explicit ARIA table roles keep it a real table for assistive tech
 * while CSS container queries collapse columns by `priority` and turn rows into two lines on narrow containers.
 * Presentational: it never fetches or sorts. Unavailable cells are the caller's job (ChangeCell / MetricValue / UnavailableValue).
 *
 * Keyboard: each interactive row has exactly one tab stop (its link or button); ArrowUp/ArrowDown/Home/End move between rows.
 * Sorting: `aria-sort` is set only on sortable headers; activating one calls `onSortChange(nextSort(...))`.
 */
export function DataTable<Row>({
  label,
  columns,
  rows,
  getRowKey,
  sort,
  onSortChange,
  rowHref,
  onRowClick,
  rowLabel,
  rowPrefetch = false,
  loading = false,
  loadingRows = 8,
  empty,
  unavailable,
  density = "compact",
  layout = "adaptive",
  minWidth,
  stickyHeader = true,
  stickyTop,
  stickyFirstColumn = false,
  maxHeight,
  className,
}: DataTableProps<Row>) {
  if (unavailable !== undefined && unavailable !== null && unavailable !== false) {
    return (
      <div className={cn("pf-terminal pf-dt-wrap", className)} data-state="unavailable">
        {unavailable}
      </div>
    );
  }

  const roles = resolveMobileRoles(columns);
  const rowHeaderId = resolveRowHeaderId(columns);
  const sortingEnabled = typeof onSortChange === "function";
  const safeMaxHeight = sanitizeCssLength(maxHeight);
  const showSkeleton = loading && rows.length === 0;
  const refreshing = loading && rows.length > 0;
  const skeletonCount = Math.max(1, Math.min(24, Math.floor(loadingRows) || 1));

  const wrapStyle = {
    "--pf-dt-top": safeMaxHeight ? "0px" : (sanitizeCssLength(stickyTop) ?? "var(--pf-header-h, 0px)"),
    ...(layout === "scroll" ? { "--pf-dt-min": sanitizeCssLength(minWidth) ?? "56rem" } : null),
    ...(safeMaxHeight ? { maxHeight: safeMaxHeight } : null),
  } as CSSProperties;

  const cellProps = (column: DataTableColumn<Row>) => ({
    "data-priority": resolvePriority(column.priority),
    "data-align": column.align ?? (column.numeric ? "end" : "start"),
    "data-mobile": roles[column.id] ?? "hidden",
    "data-numeric": column.numeric ? "" : undefined,
    style: { "--pf-flex": columnFlexValue(column.width) } as CSSProperties,
  });

  const headerCells = columns.map((column) => {
    const isSortable = sortingEnabled && column.sortable === true;
    const ariaSort = ariaSortFor(isSortable, column.id, sort);
    const direction: SortDirection | null = sort && sort.columnId === column.id ? sort.direction : null;
    const text = textOf(column.header);
    const name = column.label ?? text;
    return (
      <div
        key={column.id}
        role="columnheader"
        aria-sort={ariaSort}
        className={cn("pf-dt-th", column.headerClassName)}
        data-label={name}
        {...cellProps(column)}
      >
        {isSortable ? (
          <button
            type="button"
            className="pf-dt-sort"
            data-active={direction ? "" : undefined}
            aria-label={text === undefined ? name : undefined}
            title={name && name !== text ? name : undefined}
            onClick={() => onSortChange?.(nextSort(sort, column.id, column.defaultSortDirection ?? (column.numeric ? "desc" : "asc")))}
          >
            <span className="pf-dt-sort-text">{column.header}</span>
            <SortGlyph direction={direction} />
          </button>
        ) : (
          <span className="pf-dt-th-text" title={name && name !== text ? name : undefined}>
            {column.header}
          </span>
        )}
      </div>
    );
  });

  const skeletonRows = Array.from({ length: skeletonCount }, (_, rowIndex) => (
    <div key={`skeleton-${rowIndex}`} role="row" aria-hidden="true" className="pf-dt-row">
      {columns.map((column, columnIndex) => (
        <div key={column.id} role="cell" className="pf-dt-cell" {...cellProps(column)}>
          <SkeletonBar
            className={cn(column.numeric || column.align === "end" ? "ml-auto" : undefined)}
            width={SKELETON_WIDTHS[(rowIndex + columnIndex) % SKELETON_WIDTHS.length]}
          />
        </div>
      ))}
    </div>
  ));

  const dataRows = rows.map((row, rowIndex) => {
    const rawHref = rowHref?.(row);
    const href = typeof rawHref === "string" && rawHref.trim() ? rawHref.trim() : null;
    const interactive = href !== null || typeof onRowClick === "function";
    return (
      <div
        key={getRowKey(row, rowIndex)}
        role="row"
        className="pf-dt-row"
        data-interactive={interactive ? "" : undefined}
        onClick={interactive ? forwardRowClick : undefined}
      >
        {columns.map((column) => {
          const isRowHeader = column.id === rowHeaderId;
          const content = column.cell(row, rowIndex);
          return (
            <div
              key={column.id}
              role={isRowHeader ? "rowheader" : "cell"}
              className={cn("pf-dt-cell", column.className)}
              data-label={column.label ?? textOf(column.header)}
              {...cellProps(column)}
            >
              {interactive && isRowHeader ? (
                <RowAction
                  href={href}
                  label={rowLabel?.(row)}
                  prefetch={rowPrefetch}
                  onActivate={onRowClick ? () => onRowClick(row) : undefined}
                >
                  {content}
                </RowAction>
              ) : (
                content
              )}
            </div>
          );
        })}
      </div>
    );
  });

  const showEmpty = !loading && rows.length === 0;

  return (
    <div
      className={cn("pf-terminal pf-dt-wrap", className)}
      data-layout={layout}
      data-scroll={safeMaxHeight ? "y" : undefined}
      style={wrapStyle}
    >
      <div
        role="table"
        aria-label={label}
        aria-busy={loading ? true : undefined}
        className="pf-dt"
        data-density={density}
        data-layout={layout}
        data-sortable={sortingEnabled ? "true" : "false"}
        data-sticky-header={stickyHeader ? "" : undefined}
        data-sticky-first={stickyFirstColumn && layout === "scroll" ? "" : undefined}
        data-refreshing={refreshing ? "" : undefined}
      >
        <div role="rowgroup" className="pf-dt-head">
          <div role="row" className="pf-dt-row pf-dt-hrow">
            {headerCells}
          </div>
        </div>
        <div role="rowgroup" className="pf-dt-body" onKeyDown={onBodyKeyDown}>
          {showSkeleton ? skeletonRows : dataRows}
        </div>
      </div>
      {showSkeleton ? (
        <span role="status" className="sr-only">
          Loading {label}
        </span>
      ) : null}
      {showEmpty ? (empty === undefined ? <EmptyState title="Nothing to show" compact /> : empty) : null}
    </div>
  );
}
