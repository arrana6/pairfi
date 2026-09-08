"use client";

import Link from "next/link";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useAdminQuery } from "@/hooks/use-admin";
import { Metric, Panel, PageHeader } from "@/components/admin/admin-ui";
import { StatusBadge } from "@/components/status-badge";
import { formatCount, formatUsd, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

type Dashboard = {
  metrics: { tvlUsd: number; volume24hUsd: number; volumeTotalUsd: number; markets: number; tokens: number; activeUsers: number; tradingFeesUsd: number; protocolRevenueUsd: number; tradesToday: number };
  health: {
    indexerLastBlock: string | null;
    chainHead: string | null;
    indexerLagBlocks: number | null;
    indexerUpdatedAt: string | null;
    oracles: { symbol: string; address: string; status: string; updatedAt: string | null }[];
    protocol: { launchesPaused: boolean; tradingPaused: boolean; assetRegistryPaused: boolean; creatorFeeBps: number; protocolFeeBps: number } | null;
  };
  alerts: { id: string; type: string; severity: string; status: string; message: string; createdAt: string; pair: { pairId: string; symbol: string } | null; asset: { address: string; symbol: string } | null }[];
  series: { t: string; volume: number; tvl: number }[];
  recentFeeChanges: { id: string; feeType: string; previous: string; current: string; timestamp: string; txHash: string }[];
};

export default function AdminOverview() {
  const { data, isLoading } = useAdminQuery<Dashboard>("dashboard", "/api/admin/dashboard");
  const m = data?.metrics;
  const h = data?.health;
  const lagOk = h?.indexerLagBlocks !== null && h?.indexerLagBlocks !== undefined && h.indexerLagBlocks < 20;
  const anyPaused = h?.protocol && (h.protocol.launchesPaused || h.protocol.tradingPaused || h.protocol.assetRegistryPaused);
  const unhealthyOracles = h?.oracles.filter((o) => o.status !== "HEALTHY") ?? [];

  return (
    <div className="space-y-5">
      <PageHeader title="Overview" description="Protocol metrics from indexed on-chain data. Refreshes every 15s.">
        <div className="flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs">
          <span className={cn("size-2 rounded-full", anyPaused || unhealthyOracles.length ? "bg-amber-400" : "bg-emerald-400")} />
          Protocol health: {anyPaused ? "PAUSED CONTROLS ACTIVE" : unhealthyOracles.length ? "DEGRADED" : "HEALTHY"}
        </div>
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Metric label="TVL" value={m && formatUsd(m.tvlUsd)} loading={isLoading} />
        <Metric label="Volume 24h" value={m && formatUsd(m.volume24hUsd)} loading={isLoading} />
        <Metric label="Volume total" value={m && formatUsd(m.volumeTotalUsd)} loading={isLoading} />
        <Metric label="Markets" value={m && formatCount(m.markets)} loading={isLoading} />
        <Metric label="Tokens" value={m && formatCount(m.tokens)} loading={isLoading} />
        <Metric label="Active users" value={m && formatCount(m.activeUsers)} loading={isLoading} />
        <Metric label="Trading fees" value={m && formatUsd(m.tradingFeesUsd)} sub="curve fees, all time" loading={isLoading} />
        <Metric label="Protocol revenue" value={m && formatUsd(m.protocolRevenueUsd)} sub="protocol share of fees" loading={isLoading} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <Chart title="Volume (hourly, 7d)" data={data?.series ?? []} dataKey="volume" color="oklch(0.82 0.145 215)" />
          <Chart title="TVL (hourly, 7d)" data={data?.series ?? []} dataKey="tvl" color="oklch(0.75 0.16 160)" />
        </div>
        <div className="space-y-4">
          <Panel title="System alerts">
            <ul className="space-y-2 text-xs">
              <li className="flex items-center gap-2">
                <Dot ok={Boolean(lagOk)} /> Indexer {h?.indexerLagBlocks === null || h?.indexerLagBlocks === undefined ? "status unknown" : lagOk ? `in sync (lag ${h?.indexerLagBlocks} blocks)` : `lagging ${h?.indexerLagBlocks} blocks`}
                {h?.indexerUpdatedAt && <span className="ml-auto text-muted-foreground">{timeAgo(h.indexerUpdatedAt)}</span>}
              </li>
              <li className="flex items-center gap-2">
                <Dot ok={!anyPaused} /> {anyPaused ? "Emergency controls active" : "All emergency controls clear"}
                <Link href="/admin/emergency" className="ml-auto text-primary hover:underline">
                  Emergency
                </Link>
              </li>
              {unhealthyOracles.map((o) => (
                <li key={o.address} className="flex items-center gap-2">
                  <Dot ok={false} warn /> {o.symbol} oracle {o.status.toLowerCase()}
                  <Link href="/admin/oracles" className="ml-auto text-primary hover:underline">
                    Oracles
                  </Link>
                </li>
              ))}
              {unhealthyOracles.length === 0 && (
                <li className="flex items-center gap-2">
                  <Dot ok /> All oracles healthy
                </li>
              )}
              {data?.alerts.slice(0, 6).map((a) => (
                <li key={a.id} className="flex items-start gap-2">
                  <Dot ok={false} warn={a.severity !== "CRITICAL"} />
                  <span className="flex-1">
                    <span className="font-medium">{a.pair?.symbol ?? a.asset?.symbol ?? a.type}</span> · {a.message}
                  </span>
                  <StatusBadge status={a.status} />
                </li>
              ))}
              {data && data.alerts.length === 0 && (
                <li className="flex items-center gap-2">
                  <Dot ok /> No open risk alerts
                </li>
              )}
            </ul>
            {data && data.alerts.length > 6 && (
              <Link href="/admin/risk" className="mt-3 inline-block text-xs text-primary hover:underline">
                {data.alerts.length - 6} more in Risk
              </Link>
            )}
          </Panel>
          <Panel title="Recent fee changes">
            {data?.recentFeeChanges.length ? (
              <ul className="space-y-1.5 text-xs">
                {data.recentFeeChanges.map((f) => (
                  <li key={f.id} className="flex items-center justify-between">
                    <span>
                      {f.feeType} <span className="text-muted-foreground">{f.previous} →</span> {f.current}
                    </span>
                    <span className="text-muted-foreground">{timeAgo(f.timestamp)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">No fee changes indexed.</p>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

function Dot({ ok, warn }: { ok: boolean; warn?: boolean }) {
  return <span className={cn("mt-1 size-2 shrink-0 rounded-full", ok ? "bg-emerald-400" : warn ? "bg-amber-400" : "bg-rose-400")} />;
}

function Chart({ title, data, dataKey, color }: { title: string; data: { t: string; volume: number; tvl: number }[]; dataKey: "volume" | "tvl"; color: string }) {
  const points = data.map((d) => ({ ...d, t: new Date(d.t).getTime() }));
  return (
    <Panel title={title}>
      <div className="h-44">
        {points.length < 2 ? (
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">Snapshots accumulate as the indexer runs.</div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points}>
              <XAxis dataKey="t" tickFormatter={(v) => new Date(v).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "2-digit" })} fontSize={10} stroke="rgba(255,255,255,0.3)" minTickGap={50} />
              <YAxis orientation="right" tickFormatter={(v) => formatUsd(v)} fontSize={10} stroke="rgba(255,255,255,0.3)" width={60} />
              <Tooltip contentStyle={{ background: "oklch(0.17 0.007 260)", border: "1px solid rgba(255,255,255,0.1)", fontSize: 12 }} labelFormatter={(v) => new Date(Number(v)).toLocaleString()} formatter={(v) => [formatUsd(Number(v)), title]} />
              <Area dataKey={dataKey} stroke={color} fill={color.replace(")", " / 0.15)")} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </Panel>
  );
}
