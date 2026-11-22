"use client";

import { useMemo, useState } from "react";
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
  return (
    <span className="flex min-w-0 items-center gap-2">
      <PairGlyph baseSymbol={baseSymbol} quoteSymbol={quoteSymbol} size={18} />
      <span className="min-w-0 leading-tight">
        <span className="block truncate font-medium text-pf-fg-1">
          {baseSymbol}
          <span className="text-pf-fg-3"> / {quoteSymbol}</span>
        </span>
        <span className="pf-t-xs block truncate text-pf-fg-3">{venueLabel(row.venueId, row.venueName)}</span>
      </span>
    </span>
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
      ...(onTogglePick || onToggleSaved
        ? [{
            id: "actions",
            header: "List",
            label: "Compare and watchlist",
            priority: 2 as const,
            mobile: "secondary" as const,
            cell: (row: DiscoveryMarketRow) => (
              <span className="flex flex-wrap gap-1">
                {onTogglePick ? (
                  <button
                    type="button"
                    aria-pressed={picked?.has(row.marketKey) ?? false}
                    onClick={() => onTogglePick(row.marketKey)}
                    className="rounded-[var(--pf-radius)] border border-pf-line px-1.5 py-0.5 pf-t-xs text-pf-fg-2 hover:text-pf-fg-1"
                  >
                    {picked?.has(row.marketKey) ? "Picked" : "Compare"}
                  </button>
                ) : null}
                {onToggleSaved ? (
                  <button
                    type="button"
                    aria-pressed={saved?.has(row.marketKey) ?? false}
                    onClick={() => onToggleSaved(row.marketKey)}
                    className="rounded-[var(--pf-radius)] border border-pf-line px-1.5 py-0.5 pf-t-xs text-pf-fg-2 hover:text-pf-fg-1"
                  >
                    {saved?.has(row.marketKey) ? "On watchlist" : "Watchlist"}
                  </button>
                ) : null}
              </span>
            ),
          }]
        : []),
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
        id: "coverage",
        header: "Coverage",
        label: "Freshness and window coverage",
        priority: 2,
        mobile: "secondary",
        cell: (row) => {
          const fresh = screenerRowFreshness(row);
          return (
            <FreshnessPill
              status={fresh.status}
              ageSeconds={fresh.ageSeconds}
              coverage={screenerCoverageNote(row.windows)}
            />
          );
        },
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
        priority: 2,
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
        id: "vol5m",
        header: "5m Vol",
        label: "5m volume",
        numeric: true,
        sortable: true,
        priority: 4,
        mobile: "secondary",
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
        priority: 4,
        mobile: "secondary",
        cell: (row) => {
          const { value, reason } = presentUsd(presentWindowVolumeUsd(row.windows, "h1"));
          return <MetricValue value={value} reason={reason} size="sm" />;
        },
      },
      {
        id: "buys",
        header: "Buys",
        label: "1h buys",
        numeric: true,
        sortable: true,
        priority: 5,
        mobile: "secondary",
        cell: (row) => {
          const { value, reason } = presentCount(presentBuys(row.windows));
          return <MetricValue value={value} reason={reason} size="sm" />;
        },
      },
      {
        id: "sells",
        header: "Sells",
        label: "1h sells",
        numeric: true,
        sortable: true,
        priority: 5,
        mobile: "secondary",
        cell: (row) => {
          const { value, reason } = presentCount(presentSells(row.windows));
          return <MetricValue value={value} reason={reason} size="sm" />;
        },
      },
      {
        id: "txns",
        header: "Txns",
        label: "1h transactions",
        numeric: true,
        sortable: true,
        priority: 5,
        mobile: "secondary",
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
        cell: (row) => <AgeCell createdAt={row.createdAt} />,
      },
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

  const emptyFilterHint = [
    invalidQuery ? "That address or pool id is not valid." : null,
    !invalidQuery && query ? `No indexed pools match “${query}”.` : null,
    onlyNew || board === "new" ? "New launches are pools created in the last 7 days. Indexed Uniswap pools only. This is not a rank and not a bonding-curve board." : null,
    board === "volume" ? "Volume rank uses complete 24h USD volume only." : null,
    board === "trending" ? "Trending rank needs a complete 24h metric cursor." : null,
    board === "gainers" ? "Gainers rank uses complete 1h terminal window price change only. Missing % is not ranked." : null,
    board === "losers" ? "Losers rank uses complete 1h terminal window price change only. Missing % is not ranked." : null,
    venueLabelActive ? `Venue filter: ${venueLabelActive}.` : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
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
      className={className}
      empty={
        indexing && !query && !onlyNew && !venueLabelActive ? (
          <IndexingState
            scope="Uniswap V2, V3, and V4 pools on Robinhood Chain"
            description="Markets appear here as soon as they are indexed. An empty list means not indexed yet, not that none exist on chain 4663. Trading is not enabled."
          />
        ) : (
          <EmptyState
            title={invalidQuery ? "That address or pool id is not valid" : query || onlyNew || venueLabelActive ? "No pools match these filters" : "No indexed pools yet"}
            description={
              emptyFilterHint ||
              "PairFi indexes Uniswap V2, V3, and V4 pools on Robinhood Chain (4663). This list shows indexed data only — not every pool on chain, and never native PairFi markets on 46630."
            }
          />
        )
      }
    />
  );
}
