"use client";

import { QueryStatus } from "@/components/public-query-state";
import Link from "next/link";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Cell } from "recharts";
import { useAssets, useMarkets, useStats } from "@/hooks/use-api";
import { Skeleton } from "@/components/ui/skeleton";
import { TokenAvatar } from "@/components/token-avatar";
import { StatusBadge, assetTypeLabel } from "@/components/status-badge";
import { formatCount, formatPercent, formatUsd, trendClass } from "@/lib/format";
import { cn } from "@/lib/utils";

export default function AnalyticsPage() {
  const statsQuery = useStats();
  const marketsQuery = useMarkets({ sort: "volume" });
  const assetsQuery = useAssets();
  const stats = statsQuery.data;
  const markets = marketsQuery.data;
  const assets = assetsQuery.data;
  const quoteTotalsAvailable = !assetsQuery.view.issues.includes("Some source data is unavailable.");

  const byStatus = (markets?.markets ?? []).reduce<Record<string, number>>((acc, m) => ({ ...acc, [m.status]: (acc[m.status] ?? 0) + 1 }), {});
  const byQuote = (assets?.assets ?? []).filter((a) => a.marketCount > 0).map((a) => ({ symbol: a.symbol, markets: a.marketCount, volume: Number(a.volumeTotalUsd), liquidity: Number(a.liquidityTotalUsd) }));
  const relative = (markets?.markets ?? []).filter((m) => m.relative24h !== null).sort((a, b) => Number(b.relative24h) - Number(a.relative24h));

  return (
    <div className="space-y-6">
      <div>
        <p className="kicker">Protocol</p>
        <h1 className="text-2xl font-semibold tracking-tight">Analytics</h1>
        <p className="text-sm text-muted-foreground">Protocol totals, a bounded market sample, and quote asset coverage are reported separately. Relative performance is token return minus quote return.</p>
      </div>

      <p role="status">{[statsQuery, marketsQuery, assetsQuery].every(q => q.view.state === "UPSTREAM_UNAVAILABLE") ? "Analytics data is temporarily unavailable." : "Partial analytics: lifecycle and relative panels cover only the returned market sample."}</p>
      <QueryStatus view={statsQuery.view} label="Analytics totals" retry={statsQuery.retry} />
      {statsQuery.view.state === "LOADING" ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : stats ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
          <Card label="24h volume" value={formatUsd(stats.totals.volume24hUsd)} />
          <Card label="All-time volume" value={formatUsd(stats.totals.volumeTotalUsd)} />
          <Card label="Total liquidity" value={formatUsd(stats.totals.tvlUsd)} />
          <Card label="Markets" value={formatCount(stats.totals.markets)} />
          <Card label="Tokens" value={formatCount(stats.totals.tokens)} />
          <Card label="Traders" value={formatCount(stats.totals.traders)} />
          <Card label="Quote assets" value={formatCount(stats.totals.quoteAssets)} />
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-md border bg-card">
          <div className="border-b px-3 py-2 text-sm font-semibold">Markets by quote asset</div>
          <div className="h-64 p-2">
            {!assets || !quoteTotalsAvailable ? <QueryStatus view={assetsQuery.view} label="Analytics quote data" retry={assetsQuery.retry} /> : byQuote.length === 0 ? (
              <Empty>No markets yet.</Empty>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={byQuote}>
                  <XAxis dataKey="symbol" fontSize={11} stroke="rgba(255,255,255,0.4)" />
                  <YAxis allowDecimals={false} fontSize={10} stroke="rgba(255,255,255,0.3)" width={30} />
                  <Tooltip contentStyle={{ background: "oklch(0.17 0.007 260)", border: "1px solid rgba(255,255,255,0.1)", fontSize: 12 }} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
                  <Bar dataKey="markets" radius={[3, 3, 0, 0]}>
                    {byQuote.map((_, i) => (
                      <Cell key={i} fill={`oklch(0.78 0.15 ${(275 + i * 40) % 360})`} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
        <div className="rounded-md border bg-card">
          <div className="border-b px-3 py-2 text-sm font-semibold">Market lifecycle</div>
          <QueryStatus view={marketsQuery.view} label="Analytics market data" retry={marketsQuery.retry} empty="No markets in the returned sample." />
          {markets ? <><p className="px-4 text-xs">Sample of {markets.markets.length} markets; global total and coverage beyond this sample are unknown.</p><div className="grid grid-cols-2 gap-3 p-4 md:grid-cols-3">
            {["ACTIVE_CURVE", "GRADUATING", "GRADUATED", "PAUSED", "DEPRECATED"].map((s) => (
              <div key={s} className="rounded-md border p-3">
                <StatusBadge status={s} />
                <p className="tabular mt-2 text-2xl font-semibold">{byStatus[s] ?? 0}</p>
              </div>
            ))}
          </div></> : null}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-md border bg-card">
          <div className="border-b px-3 py-2 text-sm font-semibold">Relative leaders in returned sample · 24h</div>
          {!markets ? <QueryStatus view={marketsQuery.view} label="Relative market data" retry={marketsQuery.retry} /> : relative.length === 0 ? (
            <Empty>No computable relative returns in the returned sample; history coverage is unknown.</Empty>
          ) : (
            <ul className="divide-y text-sm">
              {relative.slice(0, 8).map((m) => (
                <li key={m.pairId} className="flex items-center justify-between px-3 py-2">
                  <Link href={`/pairs/${m.pairId}`} className="hover:underline">
                    {m.base.symbol} / {m.quote.symbol}
                  </Link>
                  <span className="flex gap-4 tabular text-xs">
                    <span className={trendClass(m.change24h)}>{m.base.symbol} {formatPercent(m.change24h, 1)}</span>
                    <span className={trendClass(m.quoteChange24h)}>{m.quote.symbol} {formatPercent(m.quoteChange24h, 1)}</span>
                    <span className={cn("font-semibold", trendClass(m.relative24h))}>{formatPercent(m.relative24h, 1)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="rounded-md border bg-card">
          <div className="border-b px-3 py-2 text-sm font-semibold">Quote asset health</div>
          <QueryStatus view={assetsQuery.view} label="Analytics quote data" retry={assetsQuery.retry} empty="No quote assets in this successful response." />
          <ul className="divide-y text-sm">
            {assets?.assets.map((a) => (
              <li key={a.address} className="flex items-center gap-3 px-3 py-2">
                <TokenAvatar symbol={a.symbol} size={24} />
                <Link href={`/assets/${a.address}`} className="font-medium hover:underline">
                  {a.symbol}
                </Link>
                <span className="text-xs text-muted-foreground">{assetTypeLabel(a.type)}</span>
                <span className="ml-auto flex items-center gap-2 text-xs">
                  <span className="tabular">{formatUsd(a.priceUsd, false)}</span>
                  <StatusBadge status={a.oracleStatus} />
                  <StatusBadge status={a.status} />
                </span>
              </li>
            ))}
            {assets && assets.assets.length === 0 && <Empty>No quote assets registered.</Empty>}
          </ul>
        </div>
      </div>
    </div>
  );
}

function Card({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-card px-4 py-3">
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="tabular mt-1 text-xl font-semibold">{value}</p>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full min-h-24 items-center justify-center p-6 text-center text-sm text-muted-foreground">{children}</div>;
}
