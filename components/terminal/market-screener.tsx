"use client";

import { useMemo, useState, type ReactNode } from "react";
import type { ActiveSort } from "@/components/terminal-ui";
import type { DiscoveryMarketRow } from "@/hooks/use-api";
import { formatCount, formatUsd, formatUsdPrice } from "@/lib/format";
import {
  ChangeCell,
  DataTable,
  EmptyState,
  FreshnessPill,
  IndexingState,
  MetricValue,
  PairGlyph,
  UnavailableState,
  formatAge,
  type DataTableColumn,
} from "@/components/terminal-ui";
import {
  V3_LIQUIDITY_USD_LABEL,
  filterScreenerMarkets,
  marketAgeSeconds,
  present24hChange,
  present24hVolumeUsd,
  presentBuys,
  presentLiquidityUsd,
  presentSells,
  presentTxns,
  presentWindowChange,
  presentWindowVolumeUsd,
  rankingUnavailableCopy,
  screenerCoverageNote,
  screenerMarketHref,
  screenerRowFreshness,
  sortScreenerRows,
  venueLabel,
  type ScreenerBoard,
  type ScreenerPresent,
} from "./market-screener-model";

export type MarketScreenerProps = {
  markets: readonly DiscoveryMarketRow[] | undefined;
  loading?: boolean;
  unavailable?: boolean;
  /** True when Discovery reports zero indexed markets (indexing / empty catalog). */
  indexing?: boolean;
  /** Active search query, for empty-state copy. */
  query?: string;
  /** Whether the New markets workspace filter is on. */
  onlyNew?: boolean;
  board?: ScreenerBoard;
  /** Page-local column sort. When `onSortChange` is set, `sort` is controlled. */
  sort?: ActiveSort | null;
  onSortChange?: (next: ActiveSort) => void;
  picked?: ReadonlySet<string>;
  onTogglePick?: (marketKey: string) => void;
  saved?: ReadonlySet<string>;
  onToggleSaved?: (marketKey: string) => void;
  rankingUnavailable?: boolean;
  rankingReason?: string | null;
  /** Search looked like an address or pool id but was not 20 or 32 bytes. */
  invalidQuery?: boolean;
  venueLabelActive?: string | null;
  onRetry?: () => void;
  /** Clears search / bounds / venue and returns to All. */
  onClearFilters?: () => void;
  /** Optional footer under the table (e.g. Load more). */
  footer?: ReactNode;
  className?: string;
};

function presentUsd(present: ScreenerPresent): { value: string | null; reason?: string } {
  if (present.kind === "unavailable") return { value: null, reason: present.reason };
  return { value: formatUsd(present.value) };
}

function presentCount(present: ScreenerPresent): { value: string | null; reason?: string } {
  if (present.kind === "unavailable") return { value: null, reason: present.reason };
  return { value: formatCount(present.value) };
}

function PairCell({ row }: { row: DiscoveryMarketRow }) {
  const [base, quote] = (row.pair ?? "").split("/");
  const baseSymbol = row.base.symbol ?? base?.trim() ?? "—";
  const quoteSymbol = row.quote.symbol ?? quote?.trim() ?? "—";
  const fresh = screenerRowFreshness(row);
  const coverage = screenerCoverageNote(row.windows);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <PairGlyph baseSymbol={baseSymbol} quoteSymbol={quoteSymbol} size={18} />
      <span className="min-w-0 leading-tight">
        <span className="block truncate font-medium text-pf-fg-1">
          {baseSymbol}
          <span className="text-pf-fg-3"> / {quoteSymbol}</span>
        </span>
        <span className="pf-t-xs flex min-w-0 items-center gap-1.5 truncate text-pf-fg-3">
          <span className="truncate">{venueLabel(row.venueId, row.venueName)}</span>
          <FreshnessPill status={fresh.status} ageSeconds={fresh.ageSeconds} coverage={coverage} compact />
        </span>
      </span>
    </span>
  );
}

function ActionToggle({
  pressed,
  label,
  pressedLabel,
  onClick,
}: {
  pressed: boolean;
  label: string;
  pressedLabel: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={pressed ? pressedLabel : label}
      title={pressed ? pressedLabel : label}
      onClick={onClick}
      className={
        pressed
          ? "inline-flex size-7 items-center justify-center rounded-[var(--pf-radius)] border border-pf-accent/50 bg-pf-ink-2 pf-t-xs font-medium text-pf-accent"
          : "inline-flex size-7 items-center justify-center rounded-[var(--pf-radius)] border border-pf-line pf-t-xs text-pf-fg-3 hover:border-pf-line-strong hover:text-pf-fg-1"
      }
    >
      {pressed ? "★" : "☆"}
    </button>
  );
}

function AgeCell({ createdAt }: { createdAt: string }) {
  const seconds = marketAgeSeconds(createdAt);
  const label = formatAge(seconds);
  if (!label) {
    return <MetricValue value={null} reason="Pool creation time is unknown." size="sm" tone="muted" />;
  }
  return <MetricValue value={label} size="sm" tone="muted" />;
}

export function MarketScreener({
  markets,
  loading = false,
  unavailable = false,
  indexing = false,
  query,
  onlyNew,
  board,
  sort: controlledSort,
  onSortChange,
  picked,
  onTogglePick,
  saved,
  onToggleSaved,
  rankingUnavailable = false,
  rankingReason,
  invalidQuery = false,
  venueLabelActive,
  onRetry,
  onClearFilters,
  footer,
  className,
}: MarketScreenerProps) {
  const [localSort, setLocalSort] = useState<ActiveSort | null>(null);
  const sort = onSortChange ? (controlledSort ?? null) : localSort;
  const setSort = onSortChange ?? setLocalSort;

  const rows = useMemo(() => {
    const allowed = filterScreenerMarkets(markets ?? []);
    return sortScreenerRows(allowed, sort);
  }, [markets, sort]);

  const columns = useMemo<DataTableColumn<DiscoveryMarketRow>[]>(
    () => [
      {
        id: "pair",
        header: "Pair",
        sortable: true,
        defaultSortDirection: "asc",
        priority: 1,
        mobile: "primary",
        rowHeader: true,
        cell: (row) => <PairCell row={row} />,
      },
      {
        id: "price",
        header: "Price",
        numeric: true,
        sortable: true,
        priority: 1,
        mobile: "value",
        cell: (row) => (
          <MetricValue
            value={row.priceUsd != null ? formatUsdPrice(row.priceUsd) : null}
            reason={row.priceUsd == null ? "No USD price for this pool yet." : undefined}
            size="sm"
          />
        ),
      },
      {
        id: "m5",
        header: "5m",
        label: "5m change",
        numeric: true,
        sortable: true,
        priority: 3,
        mobile: "secondary",
        cell: (row) => {
          const present = presentWindowChange(row.windows, "m5");
          return (
            <ChangeCell
              value={present.kind === "value" ? present.value : null}
              reason={present.kind === "unavailable" ? present.reason : undefined}
            />
          );
        },
      },
      {
        id: "h1",
        header: "1h",
        label: "1h change",
        numeric: true,
        sortable: true,
        priority: 2,
        mobile: "secondary",
        cell: (row) => {
          const present = presentWindowChange(row.windows, "h1");
          return (
            <ChangeCell
              value={present.kind === "value" ? present.value : null}
              reason={present.kind === "unavailable" ? present.reason : undefined}
            />
          );
        },
      },
      {
        id: "h24",
        header: "24h",
        label: "24h change",
        numeric: true,
        sortable: true,
        priority: 2,
        mobile: "secondary",
        cell: (row) => {
          const present = present24hChange(row);
          return (
            <ChangeCell
              value={present.kind === "value" ? present.value : null}
              reason={present.kind === "unavailable" ? present.reason : undefined}
            />
          );
        },
      },
      {
        id: "liquidity",
        header: "Liquidity",
        numeric: true,
        sortable: true,
        priority: 3,
        mobile: "secondary",
        cell: (row) => {
          const present = presentLiquidityUsd(row);
          if (present.kind === "unavailable") {
            return (
              <span className="inline-flex flex-col items-end gap-0.5">
                <MetricValue value={null} reason={present.reason} size="sm" />
                {row.venueId === "uniswap-v3" ? (
                  <span className="pf-t-micro text-pf-fg-3">{V3_LIQUIDITY_USD_LABEL}</span>
                ) : null}
              </span>
            );
          }
          return <MetricValue value={formatUsd(present.value)} size="sm" />;
        },
      },
      {
        id: "vol24h",
        header: "24h Vol",
        label: "24h volume",
        numeric: true,
        sortable: true,
        priority: 2,
        mobile: "secondary",
        cell: (row) => {
          const { value, reason } = presentUsd(present24hVolumeUsd(row));
          return <MetricValue value={value} reason={reason} size="sm" />;
        },
      },
      {
        id: "vol1h",
        header: "1h Vol",
        label: "1h volume",
        numeric: true,
        sortable: true,
        priority: 4,
        mobile: "secondary",
        cell: (row) => {
          const { value, reason } = presentUsd(presentWindowVolumeUsd(row.windows, "h1"));
          return <MetricValue value={value} reason={reason} size="sm" />;
        },
      },
      {
        id: "txns",
        header: "Txns",
        label: "1h transactions",
        numeric: true,
        sortable: true,
        priority: 4,
        mobile: "secondary",
        cell: (row) => {
          const { value, reason } = presentCount(presentTxns(row.windows));
          return <MetricValue value={value} reason={reason} size="sm" />;
        },
      },
      {
        id: "buys",
        header: "B/S",
        label: "1h buys / sells",
        numeric: true,
        priority: 5,
        mobile: "secondary",
        cell: (row) => {
          const buys = presentCount(presentBuys(row.windows));
          const sells = presentCount(presentSells(row.windows));
          if (buys.value == null && sells.value == null) {
            return <MetricValue value={null} reason={buys.reason ?? sells.reason} size="sm" />;
          }
          return (
            <span className="font-mono tabular-nums pf-t-sm">
              <span className="text-pf-up">{buys.value ?? "—"}</span>
              <span className="text-pf-fg-3">/</span>
              <span className="text-pf-down">{sells.value ?? "—"}</span>
            </span>
          );
        },
      },
      {
        id: "age",
        header: "Age",
        label: "Pool age",
        numeric: true,
        sortable: true,
        defaultSortDirection: "desc",
        priority: 3,
        mobile: "secondary",
        cell: (row) => <AgeCell createdAt={row.createdAt} />,
      },
      ...(onTogglePick || onToggleSaved
        ? [
            {
              id: "actions",
              header: "",
              label: "Watchlist and compare",
              priority: 2 as const,
              mobile: "secondary" as const,
              cell: (row: DiscoveryMarketRow) => (
                <span
                  className="flex items-center justify-end gap-1"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                >
                  {onToggleSaved ? (
                    <ActionToggle
                      pressed={saved?.has(row.marketKey) ?? false}
                      label="Add to watchlist"
                      pressedLabel="Remove from watchlist"
                      onClick={() => onToggleSaved(row.marketKey)}
                    />
                  ) : null}
                  {onTogglePick ? (
                    <button
                      type="button"
                      aria-pressed={picked?.has(row.marketKey) ?? false}
                      aria-label={picked?.has(row.marketKey) ? "Remove from compare" : "Add to compare"}
                      title={picked?.has(row.marketKey) ? "Remove from compare" : "Compare"}
                      onClick={() => onTogglePick(row.marketKey)}
                      className={
                        picked?.has(row.marketKey)
                          ? "inline-flex h-7 items-center rounded-[var(--pf-radius)] border border-pf-accent/50 bg-pf-ink-2 px-1.5 pf-t-micro font-medium text-pf-accent"
                          : "inline-flex h-7 items-center rounded-[var(--pf-radius)] border border-pf-line px-1.5 pf-t-micro text-pf-fg-3 hover:border-pf-line-strong hover:text-pf-fg-1"
                      }
                    >
                      {picked?.has(row.marketKey) ? "Cmp" : "+"}
                    </button>
                  ) : null}
                </span>
              ),
            },
          ]
        : []),
    ],
    [onTogglePick, onToggleSaved, picked, saved],
  );

  if (rankingUnavailable) {
    const copy = rankingUnavailableCopy(board, rankingReason);
    return (
      <div className={className}>
        <div className="mb-3 flex justify-center">
          <FreshnessPill status="unknown" coverage="unavailable" label="Not ranked" detail={copy.badgeDetail} />
        </div>
        <UnavailableState
          title={copy.title}
          description={copy.description}
          detail="Missing volume is not shown as zero."
        />
      </div>
    );
  }

  if (unavailable) {
    return (
      <UnavailableState
        title="Discovery data unavailable"
        description="PairFi could not load Robinhood Chain (4663) pool data right now. No numbers are shown instead of guessed ones."
        detail="Uniswap V2, V3, and V4 pools indexed by PairFi. Trading is not enabled."
        retry={
          onRetry ? (
            <button type="button" onClick={onRetry} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline">
              Retry
            </button>
          ) : undefined
        }
        className={className}
      />
    );
  }

  const filteredEmpty = Boolean(query || onlyNew || venueLabelActive || board === "volume" || board === "trending" || board === "gainers" || board === "losers");
  const emptyFilterHint = [
    invalidQuery ? "That address or pool id is not valid." : null,
    !invalidQuery && query ? `No indexed pools match “${query}”.` : null,
    onlyNew || board === "new" ? "New launches: pools created in the last 7 days." : null,
    board === "volume" ? "Volume board needs complete 24h USD volume." : null,
    board === "trending" ? "Trending needs a complete 24h metric cursor." : null,
    board === "gainers" || board === "losers" ? "Movers need complete 1h window price change." : null,
    venueLabelActive ? `Venue: ${venueLabelActive}.` : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={className}>
      <DataTable
        label="Robinhood Chain pools"
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.marketKey}
        sort={sort}
        onSortChange={setSort}
        rowHref={(row) => screenerMarketHref(row)}
        rowLabel={(row) => `${row.pair}, open market`}
        loading={loading}
        loadingRows={8}
        layout="adaptive"
        density="compact"
        stickyHeader
        empty={
          indexing && !filteredEmpty ? (
            <IndexingState
              scope="Uniswap V2, V3, and V4 pools on Robinhood Chain"
              description="Markets appear as soon as they are indexed. Empty means not indexed yet — not that none exist on 4663."
            />
          ) : (
            <EmptyState
              title={
                invalidQuery
                  ? "Invalid address or pool id"
                  : filteredEmpty
                    ? "No pools match"
                    : "No indexed pools yet"
              }
              description={
                emptyFilterHint ||
                "Indexed Uniswap V2/V3/V4 pools on Robinhood Chain (4663) only. Native 46630 markets stay on Markets."
              }
              action={
                onClearFilters && filteredEmpty ? (
                  <button
                    type="button"
                    onClick={onClearFilters}
                    className="pf-t-sm text-pf-accent underline-offset-2 hover:underline"
                  >
                    Clear filters
                  </button>
                ) : undefined
              }
            />
          )
        }
      />
      {footer}
    </div>
  );
}
