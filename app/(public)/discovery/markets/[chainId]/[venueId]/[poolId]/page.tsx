"use client";

import { use } from "react";
import Link from "next/link";
import { useDiscoveryCandles, useDiscoveryMarket } from "@/hooks/use-api";
import { VenueBadge } from "@/components/discovery/venue-badge";
import { DiscoveryMarketChart } from "@/components/discovery/discovery-chart";
import { ExplorerLink } from "@/components/explorer-link";
import { Skeleton } from "@/components/ui/skeleton";
import { formatPercent, formatUsd, shortAddress, timeAgo } from "@/lib/format";
import { discoveryTradeCount } from "@/lib/discovery/view";
import { ClientTime } from "@/components/client-time";

export default function DiscoveryMarketPage({
  params,
}: {
  params: Promise<{ chainId: string; venueId: string; poolId: string }>;
}) {
  const { chainId, venueId, poolId } = use(params);
  const { data, isLoading, isError } = useDiscoveryMarket(chainId, venueId, poolId);
  const candles = useDiscoveryCandles(chainId, venueId, poolId, "5m");

  if (isLoading) return <Skeleton className="h-96" />;
  if (isError || !data) {
    return <p className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">Market not found in the Robinhood index.</p>;
  }
  const m = data.market;
  const related = data.relatedMarkets ?? [];
  const chartAvailable = (candles.data?.candles.length ?? 0) > 0;

  return (
    <div className="space-y-5">
      <Link href="/#live-robinhood-markets" className="text-xs text-primary hover:underline">
        ← Markets
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{m.pair}</h1>
            <VenueBadge classification={m.classification} venueName={m.venueName} venueId={m.venueId} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">Robinhood Chain Mainnet · 4663 · Analytics / discovery only</p>
          <p className="text-xs text-muted-foreground">Not a PairFi launch. External Buy/Sell is disabled.</p>
        </div>
      </div>

      <p role="status" className="text-xs text-muted-foreground">
        {m.metricsCoverage === "complete" ? `24h metrics through ${m.metricsAsOf ?? "the last completed window"}.` : "24h metrics unavailable: continuous live coverage is incomplete."}
      </p>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Price" value={m.priceUsd != null ? formatUsd(m.priceUsd, false) : m.priceQuote ?? "—"} />
        <Stat label="24h" value={m.change24hPct != null ? formatPercent(m.change24hPct) : "—"} />
        <Stat label="Liquidity" value={m.liquidityUsd != null ? formatUsd(m.liquidityUsd) : m.liquidity ?? "—"} />
        <Stat label="Vol 24h" value={m.volume24hUsd != null ? formatUsd(m.volume24hUsd) : "—"} />
        <Stat label="Trades" value={m.metricsCoverage === "complete" ? discoveryTradeCount(m.trades24h, null) : "—"} />
        <Stat label="Buys / Sells 24h" value={`${m.buys24h ?? "—"} / ${m.sells24h ?? "—"}`} />
        <Stat label="Age" value={timeAgo(m.createdAt)} />
        <Stat label="Venue" value={m.venueName} />
      </dl>

      <DiscoveryMarketChart
        chainId={chainId}
        venueId={venueId}
        poolId={poolId}
        quoteSymbol={m.quote.symbol ?? "QUOTE"}
        hasTrades={m.tradeCount > 0}
        chartAvailable={chartAvailable}
      />

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-md border bg-card p-4">
          <h2 className="text-sm font-semibold">Token info</h2>
          <dl className="mt-3 space-y-2 text-sm">
            <KV k="Name" v={m.base.name ?? "—"} />
            <KV k="Symbol" v={m.base.symbol ?? "—"} />
            <KV k="Decimals" v={m.base.decimals != null ? String(m.base.decimals) : "—"} />
            <KV k="Total supply" v={m.base.totalSupply ?? "—"} />
            <KV k="Base contract" v={<ExplorerLink value={m.base.address} kind="token" chainId={Number(chainId)} />} />
            <KV k="Quote contract" v={<ExplorerLink value={m.quote.address} kind="token" chainId={Number(chainId)} />} />
          </dl>
        </div>
        <div className="rounded-md border bg-card p-4">
          <h2 className="text-sm font-semibold">Contract info</h2>
          <dl className="mt-3 space-y-2 text-sm">
            <KV k="Pool ID" v={<span className="mono text-xs">{shortAddress(m.poolId, 8)}</span>} />
            <KV
              k="Pool address"
              v={m.poolAddress ? <ExplorerLink value={m.poolAddress} kind="address" chainId={Number(chainId)} /> : "—"}
            />
            <KV k="Fee tier" v={m.feeTier != null ? String(m.feeTier) : "—"} />
            <KV k="Created" v={timeAgo(m.createdAt)} />
          </dl>
        </div>
      </section>

      {related.length > 0 && (
        <section>
          <h2 className="mb-2 text-lg font-semibold">Other markets</h2>
          <div className="space-y-2">
            {related.map((r) => (
              <Link
                key={r.marketKey}
                href={`/discovery/markets/${r.chainId}/${r.venueId}/${r.poolId}`}
                className="flex items-center justify-between rounded-md border bg-card p-3"
              >
                <div>
                  <p className="font-medium">{r.pair}</p>
                  <VenueBadge classification={r.classification} venueName={r.venueName} venueId={r.venueId} />
                </div>
                <p className="text-sm">{r.priceUsd != null ? formatUsd(r.priceUsd, false) : r.priceQuote ?? "—"}</p>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 className="mb-2 text-lg font-semibold">Recent swaps</h2>
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left">
                <th>Time</th>
                <th>Side</th>
                <th className="!text-right">Price</th>
                <th>Tx</th>
              </tr>
            </thead>
            <tbody>
              {data.swaps.length === 0 && (
                <tr className="border-t">
                  <td colSpan={4} className="px-3 py-8 text-center text-muted-foreground">
                    No trade history yet.
                  </td>
                </tr>
              )}
              {data.swaps.map((s) => (
                <tr key={s.txHash + s.timestamp} className="border-t">
                  <td className="px-3 py-2">
                    <ClientTime date={s.timestamp} />
                  </td>
                  <td className="px-3">{s.side}</td>
                  <td className="tabular px-3 text-right">{s.priceQuote}</td>
                  <td className="px-3">
                    <ExplorerLink value={s.txHash} kind="tx" chainId={Number(chainId)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Showing the latest 25 swaps. Older history stays on the indexer.</p>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-card px-3 py-2">
      <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm font-medium">{value}</dd>
    </div>
  );
}

function KV({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="text-right">{v}</dd>
    </div>
  );
}
