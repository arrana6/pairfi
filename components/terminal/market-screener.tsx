"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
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
  RANKING_WITHHELD_NOTE,
  activeFilterNote,
  rankingUnavailableCopy,
  screenerCoverageNote,
  screenerMarketHref,
  screenerPairSymbols,
  screenerPoolShort,
  screenerRowFreshness,
  sortScreenerRows,
  type ScreenerBoard,
  type ScreenerPresent,
} from "./market-screener-model";
import { screenerRowTokenHref, screenerTokenHref } from "@/lib/terminal/screener-token-search";
import { presentPoolDex } from "@/lib/terminal/asset-detail-model";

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
  /** Last-indexed-swap window. Empty results must not read as an empty catalog. */
  activityWindow?: "1h" | "24h" | "7d" | null;
  onRetry?: () => void;
  /** Clears search / bounds / venue and returns to All. */
  onClearFilters?: () => void;
  /** All-board href shown when Gainers or Losers cannot be ranked. */
  viewAllHref?: string;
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
  const { baseSymbol, quoteSymbol } = screenerPairSymbols(row);
  const fresh = screenerRowFreshness(row);
  const coverage = screenerCoverageNote(row.windows);
  const poolShort = screenerPoolShort(row.poolId);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <PairGlyph baseSymbol={baseSymbol} quoteSymbol={quoteSymbol} size={18} />
      <span className="min-w-0 leading-tight">
        <span className="block truncate font-medium text-pf-fg-1">
          {baseSymbol}
          <span className="text-pf-fg-3"> / {quoteSymbol}</span>
        </span>
        <span className="pf-t-xs flex min-w-0 items-center gap-1.5 truncate text-pf-fg-3">
          <span className="truncate">
            {presentPoolDex(row)}
            {poolShort ? ` · ${poolShort}` : ""}
          </span>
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
          ? "inline-flex size-11 items-center justify-center rounded-[var(--pf-radius)] border border-pf-accent/50 bg-pf-ink-2 pf-t-xs font-medium text-pf-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
          : "inline-flex size-11 items-center justify-center rounded-[var(--pf-radius)] border border-pf-line pf-t-xs text-pf-fg-3 hover:border-pf-line-strong hover:text-pf-fg-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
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
  activityWindow = null,
  onRetry,
  onClearFilters,
  viewAllHref,
  footer,
  className,
}: MarketScreenerProps) {
  const [localSort, setLocalSort] = useState<ActiveSort | null>(null);
  const sort = onSortChange ? (controlledSort ?? null) : localSort;
  const setSort = onSortChange ?? setLocalSort;

  const withholdUnrankedMovers = rankingUnavailable && (board === "gainers" || board === "losers");
  const rows = useMemo(() => {
    if (withholdUnrankedMovers) return [];
    const allowed = filterScreenerMarkets(markets ?? []);
    return sortScreenerRows(allowed, sort);
  }, [markets, sort, withholdUnrankedMovers]);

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
        width: "16rem",
        cell: (row) => <PairCell row={row} />,
      },
      {
        id: "price",
        header: "Price",
        numeric: true,
        sortable: true,
        priority: 1,
        mobile: "value",
        width: "9rem",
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
        width: "4.75rem",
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
        width: "4.75rem",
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
        width: "4.75rem",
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
        width: "6.5rem",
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
        id: "vol5m",
        header: "5m Vol",
        label: "5m volume",
        numeric: true,
        sortable: true,
        priority: 3,
        mobile: "secondary",
        width: "5.75rem",
        cell: (row) => {
          const { value, reason } = presentUsd(presentWindowVolumeUsd(row.windows, "m5"));
          return <MetricValue value={value} reason={reason} size="sm" />;
        },
      },
      {
        id: "vol1h",
        header: "1h Vol",
        label: "1h volume",
        numeric: true,
        sortable: true,
        priority: 3,
        mobile: "secondary",
        width: "5.75rem",
        cell: (row) => {
          const { value, reason } = presentUsd(presentWindowVolumeUsd(row.windows, "h1"));
          return <MetricValue value={value} reason={reason} size="sm" />;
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
        width: "5.75rem",
        cell: (row) => {
          const { value, reason } = presentUsd(present24hVolumeUsd(row));
          return <MetricValue value={value} reason={reason} size="sm" />;
        },
      },
      {
        id: "buys",
        header: "Buys",
        label: "1h buys",
        numeric: true,
        sortable: true,
        priority: 4,
        mobile: "secondary",
        width: "4.25rem",
        cell: (row) => {
          const { value, reason } = presentCount(presentBuys(row.windows));
          return <MetricValue value={value} reason={reason} size="sm" tone="up" />;
        },
      },
      {
        id: "sells",
        header: "Sells",
        label: "1h sells",
        numeric: true,
        sortable: true,
        priority: 4,
        mobile: "secondary",
        width: "4.25rem",
        cell: (row) => {
          const { value, reason } = presentCount(presentSells(row.windows));
          return <MetricValue value={value} reason={reason} size="sm" tone="down" />;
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
        width: "4.25rem",
        cell: (row) => {
          const { value, reason } = presentCount(presentTxns(row.windows));
          return <MetricValue value={value} reason={reason} size="sm" />;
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
        width: "3.75rem",
        cell: (row) => <AgeCell createdAt={row.createdAt} />,
      },
      {
        id: "token",
        header: "Token",
        label: "Token detail",
        priority: 2,
        mobile: "secondary",
        width: "4.5rem",
        cell: (row) => {
          const href = screenerRowTokenHref(row.base.address);
          const { baseSymbol } = screenerPairSymbols(row);
          if (!href) {
            return <span className="pf-t-micro text-pf-fg-3">Token unavailable</span>;
          }
          return (
            <Link
              href={href}
              aria-label={`Open ${baseSymbol} token detail`}
              className="inline-flex h-11 items-center pf-t-micro text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
              onClick={(event) => event.stopPropagation()}
            >
              {baseSymbol}
            </Link>
          );
        },
      },
      {
        id: "quote",
        header: "Quote",
        label: "Quote token",
        priority: 3,
        mobile: "secondary",
        width: "4.75rem",
        cell: (row) => {
          const href = screenerRowTokenHref(row.quote.address);
          const { quoteSymbol } = screenerPairSymbols(row);
          if (!href) {
            return <span className="pf-t-micro text-pf-fg-3">Quote unavailable</span>;
          }
          return (
            <Link
              href={href}
              aria-label={`Open ${quoteSymbol} quote token detail`}
              className="inline-flex h-11 items-center pf-t-micro text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
              onClick={(event) => event.stopPropagation()}
            >
              {quoteSymbol}
            </Link>
          );
        },
      },
      ...(onTogglePick || onToggleSaved
        ? [
            {
              id: "actions",
              header: "",
              label: "Watchlist and compare",
              priority: 2 as const,
              width: "4.5rem",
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
                          ? "inline-flex h-11 items-center rounded-[var(--pf-radius)] border border-pf-accent/50 bg-pf-ink-2 px-2 pf-t-micro font-medium text-pf-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
                          : "inline-flex h-11 items-center rounded-[var(--pf-radius)] border border-pf-line px-2 pf-t-micro text-pf-fg-3 hover:border-pf-line-strong hover:text-pf-fg-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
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

  if (unavailable) {
    return (
      <UnavailableState
        title="Discovery unavailable"
        description="Could not load Robinhood Chain pools. No figures were filled in."
        retry={
          onRetry ? (
            <button type="button" onClick={onRetry} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
              Retry
            </button>
          ) : undefined
        }
        className={className}
      />
    );
  }

  const rankingCopy = rankingUnavailable ? rankingUnavailableCopy(board, rankingReason) : null;
  const rankingEmpty = Boolean(rankingCopy && rows.length === 0);
  const filteredEmpty = Boolean(
    query || onlyNew || venueLabelActive || activityWindow || (!rankingUnavailable && (board === "volume" || board === "trending" || board === "gainers" || board === "losers")),
  );
  const tokenHref = screenerTokenHref(query);
  const emptyFilterHint = [
    invalidQuery ? "Invalid address or pool id." : null,
    !invalidQuery && query ? `No pools match “${query}”.` : null,
    tokenHref ? "Open the token page for this contract. Missing index data stays unavailable." : null,
    venueLabelActive ? `Venue: ${venueLabelActive}.` : null,
    activityWindow ? activeFilterNote(activityWindow) : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={className}>
      <p className="pf-t-xs mb-2 m-0 text-pf-fg-3">USD prices are indexed and unverified. Open a market to see its price evidence.</p>
      {rankingCopy ? (
        <p role="status" className="pf-t-xs mb-2 m-0 text-pf-fg-3">
          {rankingEmpty ? `${rankingCopy.title}. ${RANKING_WITHHELD_NOTE}` : `${rankingCopy.title} · ${rankingCopy.badgeDetail}`}
        </p>
      ) : null}
      <DataTable
        label="Robinhood Chain pools"
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.marketKey}
        sort={sort}
        onSortChange={setSort}
        rowHref={(row) => screenerMarketHref(row)}
        rowLabel={(row) => {
          const { baseSymbol, quoteSymbol } = screenerPairSymbols(row);
          return `${baseSymbol} / ${quoteSymbol}, open market`;
        }}
        loading={loading}
        loadingRows={8}
        className="pf-screener"
        layout="adaptive"
        density="compact"
        stickyHeader
        empty={
          indexing && !filteredEmpty ? (
            <IndexingState scope="Robinhood Chain pools" description="No indexed pools yet." compact />
          ) : (
            <EmptyState
              title={invalidQuery ? "Invalid address or pool id" : rankingEmpty && rankingCopy ? rankingCopy.title : filteredEmpty ? "No pools match" : "No pools"}
              description={(rankingEmpty && rankingCopy ? rankingCopy.description : emptyFilterHint) || undefined}
              compact
              action={
                tokenHref || (withholdUnrankedMovers && viewAllHref) || (onClearFilters && filteredEmpty) ? (
                  <span className="inline-flex flex-wrap items-center justify-center gap-3">
                    {tokenHref ? (
                      <Link href={tokenHref} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
                        Open token detail
                      </Link>
                    ) : null}
                    {withholdUnrankedMovers && viewAllHref ? (
                      <a href={viewAllHref} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
                        View all markets
                      </a>
                    ) : null}
                    {onClearFilters && filteredEmpty ? (
                      <button
                        type="button"
                        onClick={onClearFilters}
                        className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
                      >
                        Clear filters
                      </button>
                    ) : null}
                  </span>
                ) : undefined
              }
            />
          )
        }
      />
      {withholdUnrankedMovers ? null : footer}
    </div>
  );
}
