"use client";

import { QueryStatus } from "@/components/public-query-state";
import type { PublicView } from "@/lib/public-data/query-state";
import Link from "next/link";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Cell } from "recharts";
import { useAssets, useAnalytics } from "@/hooks/use-api";
import { Skeleton } from "@/components/ui/skeleton";
import { TokenAvatar } from "@/components/token-avatar";
import { StatusBadge, assetTypeLabel } from "@/components/status-badge";
import { formatCount, formatPercent, formatUsd, trendClass } from "@/lib/format";
import { MetricScope } from "@/components/metric-scope";
import type { MetricCoverage } from "@/lib/analytics/coverage";
import { cn } from "@/lib/utils";

export default function AnalyticsPage() {
  const analyticsQuery = useAnalytics();
  const assetsQuery = useAssets("ACTIVE");
  const { data: stats, isLoading, isError } = analyticsQuery;
  const { data: assets, isLoading: assetsLoading, isError: assetsError } = assetsQuery;
  // Public Data UX query state; optional because offline page fixtures may provide only the raw query fields.
  const analyticsView = analyticsQuery.view as PublicView | undefined;
  const assetsView = assetsQuery.view as PublicView | undefined;
  const analytics = stats?.analytics;
  const byStatus = analytics?.lifecycle;
  const byQuote = analytics?.byQuote ?? [];
  const relative = analytics?.relative ?? [];
  const loading = analyticsView ? analyticsView.state === "LOADING" : isLoading;
  const unavailable = isError || analyticsView?.state === "UPSTREAM_UNAVAILABLE" || (!loading && !analytics);
  const metrics = analytics?.metrics;

  return (
    <div className="space-y-6">
      <div>
        <p className="kicker">Protocol</p>
        <h1 className="text-2xl font-semibold tracking-tight">Analytics</h1>
        <p className="text-sm text-muted-foreground">Coverage is shown for every metric. GLOBAL means all records in the stated indexed universe, not all on-chain activity. Relative performance is token return minus quote return.</p>
        <nav aria-label="Related pages" className="mt-2 text-sm text-muted-foreground">
          <Link href="/markets" className="underline-offset-2 hover:underline">DEXOMO markets</Link>
          <span className="px-1.5" aria-hidden="true">·</span>
          <Link href="/pairs" className="underline-offset-2 hover:underline">Pairs</Link>
          <span className="px-1.5" aria-hidden="true">·</span>
          <Link href="/portfolio" className="underline-offset-2 hover:underline">Portfolio</Link>
        </nav>
      </div>

      {analyticsView ? <QueryStatus view={analyticsView} label="Analytics data" retry={analyticsQuery.retry} /> : null}

      {!unavailable && analytics?.freshness?.stale ? (
        <p role="status" data-testid="indexer-stale" className="rounded border border-amber-500/40 px-3 py-2 text-sm text-amber-600">
          Indexer data is stale: last checkpoint block {analytics.freshness.lastBlock} at {analytics.freshness.updatedAt} ({analytics.freshness.ageSeconds}s old). Totals reflect that checkpoint and may omit newer activity.
        </p>
      ) : null}

      {unavailable ? <Empty>Analytics unavailable. Totals and rankings could not be verified.</Empty> : loading || !stats ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : stats ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
          <Card label="Observed 24h volume" value={formatUsd(stats.totals.volume24hUsd)} metric={metrics?.volume24hUsd} />
          <Card label="Indexed cumulative volume" value={formatUsd(stats.totals.volumeTotalUsd)} metric={metrics?.volumeTotalUsd} />
          <Card label="Valued liquidity" value={formatUsd(stats.totals.tvlUsd)} metric={metrics?.tvlUsd} />
          <Card label="Markets" value={formatCount(stats.totals.markets)} metric={metrics?.markets} />
          <Card label="Tokens" value={formatCount(stats.totals.tokens)} metric={metrics?.tokens} />
          <Card label="Retained-history traders" value={formatCount(stats.totals.traders)} metric={metrics?.traders} />
          <Card label="Quote assets" value={formatCount(stats.totals.quoteAssets)} metric={metrics?.quoteAssets} />
        </div>
      ) : null}

      {!unavailable && analytics && <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-md border bg-card">
          <div className="border-b px-3 py-2 text-sm font-semibold">Markets by quote asset<MetricScope metric={metrics?.byQuote} /></div>
          <div className="h-64 p-2">
            {byQuote.length === 0 ? (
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
          <div className="border-b px-3 py-2 text-sm font-semibold">Market lifecycle<MetricScope metric={metrics?.lifecycle} /></div>
          <div className="grid grid-cols-2 gap-3 p-4 md:grid-cols-3">
            {["CREATED", "ACTIVE_CURVE", "GRADUATING", "GRADUATED", "PAUSED", "DEPRECATED"].map((s) => (
              <div key={s} className="rounded-md border p-3">
                <StatusBadge status={s} />
                <p className="tabular mt-2 text-2xl font-semibold">{byStatus?.[s] == null ? "—" : byStatus[s]}</p>
              </div>
            ))}
          </div>
        </div>
      </div>}

      {!unavailable && analytics && <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-md border bg-card">
          <div className="border-b px-3 py-2 text-sm font-semibold">Relative performance leaders · 24h<MetricScope metric={metrics?.relative} /></div>
          {relative.length === 0 ? (
            <Empty>No eligible markets with full 24h price history in this universe.</Empty>
          ) : (
            <ul className="divide-y text-sm">
              {relative.slice(0, 8).map((m) => (
                <li key={m.pairId} className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                  <Link href={`/pairs/${m.pairId}`} className="hover:underline">
                    {m.baseSymbol} / {m.quoteSymbol}
                  </Link>
                  <span className="flex flex-wrap gap-x-4 gap-y-1 tabular text-xs">
                    <span className={trendClass(m.change24h)}>{m.baseSymbol} {formatPercent(m.change24h, 1)}</span>
                    <span className={trendClass(m.quoteChange24h)}>{m.quoteSymbol} {formatPercent(m.quoteChange24h, 1)}</span>
                    <span className={cn("font-semibold", trendClass(m.relative24h))}>{formatPercent(m.relative24h, 1)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="rounded-md border bg-card">
          <div className="border-b px-3 py-2 text-sm font-semibold">Quote asset health<MetricScope metric={assetsError ? undefined : assets?.meta?.coverage ?? metrics?.quoteHealth} /></div>
          {assetsView ? <QueryStatus view={assetsView} label="Analytics quote data" retry={assetsQuery.retry} empty="No quote assets in this successful response." /> : null}
          <ul className="divide-y text-sm">
            {!assetsError && assets?.assets.map((a) => (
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
            {assetsError ? <Empty>Quote asset health unavailable.</Empty> : assetsLoading ? <Empty>Loading quote assets…</Empty> : assets && assets.assets.length === 0 && <Empty>No active quote assets in this source.</Empty>}
          </ul>
        </div>
      </div>}
    </div>
  );
}

function Card({ label, value, metric }: { label: string; value: string; metric?: MetricCoverage }) {
  return (
    <div className="rounded-md border bg-card px-4 py-3">
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="tabular mt-1 text-xl font-semibold">{value}</p>
      <MetricScope metric={metric} />
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full min-h-24 items-center justify-center p-6 text-center text-sm text-muted-foreground">{children}</div>;
}
