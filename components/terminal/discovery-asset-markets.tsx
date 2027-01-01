"use client";

import { useMemo } from "react";
import Link from "next/link";
import type { DiscoveryMarketRow } from "@/hooks/use-api";
import { VenueBadge } from "@/components/discovery/venue-badge";
import {
  ChangeCell,
  DataTable,
  EmptyState,
  FreshnessPill,
  MetricValue,
  PairGlyph,
  type DataTableColumn,
} from "@/components/terminal-ui";
import {
  present24hVolumeUsd,
  presentLiquidityUsd,
  screenerRowFreshness,
  V3_LIQUIDITY_USD_LABEL,
} from "@/components/terminal/market-screener-model";
import {
  assetMarketHref,
  presentAssetPrice,
  presentChange24h,
  presentPoolDex,
  presentTrades24h,
} from "@/lib/terminal/asset-detail-model";
import { formatCount, formatDecimalString, formatUsd, formatUsdPrice } from "@/lib/format";
import { screenerRowTokenHref } from "@/lib/terminal/screener-token-search";

function presentUsd(present: { kind: "value"; value: string | number } | { kind: "unavailable"; reason: string }): {
  value: string | null;
  reason?: string;
} {
  if (present.kind === "unavailable") return { value: null, reason: present.reason };
  return { value: formatUsd(present.value) };
}

function PairCell({ row }: { row: DiscoveryMarketRow }) {
  const baseSymbol = row.base.symbol?.trim() || "Token";
  const quoteSymbol = row.quote.symbol?.trim() || "Quote";
  const fresh = screenerRowFreshness(row);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <PairGlyph baseSymbol={baseSymbol} quoteSymbol={quoteSymbol} size={18} />
      <span className="min-w-0 leading-tight">
        <span className="block truncate font-medium text-pf-fg-1">
          {baseSymbol}
          <span className="text-pf-fg-3"> / {quoteSymbol}</span>
        </span>
        <span className="pf-t-xs flex min-w-0 items-center gap-1.5 truncate text-pf-fg-3">
          <span className="truncate">{presentPoolDex(row)}</span>
          <FreshnessPill status={fresh.status} ageSeconds={fresh.ageSeconds} compact />
        </span>
      </span>
    </span>
  );
}

export function DiscoveryAssetMarkets({
  markets,
  chartMarketKey,
  onSelectChart,
}: {
  markets: readonly DiscoveryMarketRow[];
  chartMarketKey: string | null;
  onSelectChart: (marketKey: string) => void;
}) {
  const columns = useMemo<DataTableColumn<DiscoveryMarketRow>[]>(
    () => [
      {
        id: "pair",
        header: "Pair",
        priority: 1,
        mobile: "primary",
        rowHeader: true,
        width: "16rem",
        cell: (row) => <PairCell row={row} />,
      },
      {
        id: "dex",
        header: "DEX",
        priority: 2,
        mobile: "secondary",
        width: "8rem",
        cell: (row) => <VenueBadge classification={row.classification} venueName={row.venueName} venueId={row.venueId} />,
      },
      {
        id: "price",
        header: "Price",
        numeric: true,
        priority: 1,
        mobile: "value",
        width: "8rem",
        cell: (row) => {
          const price = presentAssetPrice(row);
          return (
            <MetricValue
              value={price.usd != null ? formatUsdPrice(price.usd) : price.quote != null ? `${formatDecimalString(price.quote)} ${price.quoteSymbol}` : null}
              reason={price.reason ?? undefined}
              size="sm"
            />
          );
        },
      },
      {
        id: "h24",
        header: "24h",
        label: "24h change",
        numeric: true,
        priority: 3,
        mobile: "secondary",
        width: "4.75rem",
        cell: (row) => {
          const present = presentChange24h(row);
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
        priority: 2,
        mobile: "secondary",
        width: "6.5rem",
        cell: (row) => {
          const present = presentLiquidityUsd(row);
          if (present.kind === "unavailable") {
            return (
              <span className="inline-flex flex-col items-end gap-0.5">
                <MetricValue value={null} reason={present.reason} size="sm" />
                {row.venueId === "uniswap-v3" ? <span className="pf-t-micro text-pf-fg-3">{V3_LIQUIDITY_USD_LABEL}</span> : null}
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
        priority: 2,
        mobile: "secondary",
        width: "5.75rem",
        cell: (row) => {
          const { value, reason } = presentUsd(present24hVolumeUsd(row));
          return <MetricValue value={value} reason={reason} size="sm" />;
        },
      },
      {
        id: "txns",
        header: "Txns",
        label: "24h transactions",
        numeric: true,
        priority: 3,
        mobile: "secondary",
        width: "4.5rem",
        cell: (row) => {
          const present = presentTrades24h(row);
          return (
            <MetricValue
              value={present.kind === "value" ? formatCount(present.value) : null}
              reason={present.kind === "unavailable" ? present.reason : undefined}
              size="sm"
            />
          );
        },
      },
      {
        id: "quote",
        header: "Quote",
        label: "Quote token",
        priority: 3,
        mobile: "secondary",
        width: "6.5rem",
        cell: (row) => {
          const quoteHref = screenerRowTokenHref(row.quote.address);
          const quoteSymbol = row.quote.symbol?.trim() || "Quote";
          if (!quoteHref) {
            return <span className="pf-t-xs text-pf-fg-3">{quoteSymbol}</span>;
          }
          return (
            <span
              className="flex items-center justify-end"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
            >
              <Link
                href={quoteHref}
                aria-label={`Open ${quoteSymbol} quote token detail`}
                className="pf-t-xs text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
              >
                {quoteSymbol} token
              </Link>
            </span>
          );
        },
      },
      {
        id: "chart",
        header: "",
        label: "Chart this pool",
        priority: 2,
        mobile: "secondary",
        width: "5.5rem",
        cell: (row) => (
          <span
            className="flex items-center justify-end"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
          >
            <button
              type="button"
              aria-pressed={chartMarketKey === row.marketKey}
              aria-label={chartMarketKey === row.marketKey ? `Charting ${row.pair}` : `Chart ${row.pair}`}
              onClick={() => onSelectChart(row.marketKey)}
              className={
                chartMarketKey === row.marketKey
                  ? "inline-flex h-11 items-center rounded-[var(--pf-radius)] border border-pf-accent/50 bg-pf-ink-2 px-2 pf-t-micro font-medium text-pf-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
                  : "inline-flex h-11 items-center rounded-[var(--pf-radius)] border border-pf-line px-2 pf-t-micro text-pf-fg-3 hover:border-pf-line-strong hover:text-pf-fg-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
              }
            >
              {chartMarketKey === row.marketKey ? "Charting" : "Chart"}
            </button>
          </span>
        ),
      },
    ],
    [chartMarketKey, onSelectChart],
  );

  return (
    <DataTable
      label="Indexed pools for this token"
      columns={columns}
      rows={markets}
      getRowKey={(row) => row.marketKey}
      rowHref={(row) => assetMarketHref(row)}
      rowLabel={(row) => `${row.pair}, open pool`}
      layout="adaptive"
      density="compact"
      stickyHeader
      empty={
        <EmptyState
          title="TOKEN DISCOVERED · NO ACTIVE MARKET"
          description="Price and chart are omitted. Tokens without a market are not scanned chain-wide in this phase."
          compact
        />
      }
    />
  );
}
