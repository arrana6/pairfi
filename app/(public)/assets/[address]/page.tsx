"use client";

import { use } from "react";
import Link from "next/link";
import { Area, AreaChart, ResponsiveContainer, Tooltip, YAxis } from "recharts";
import { ApiError, useAsset } from "@/hooks/use-api";
import { TokenAvatar } from "@/components/token-avatar";
import { StatusBadge, assetTypeLabel, Pill } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { MarketTable } from "@/components/market-table";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { formatCount, formatUsd, timeAgo } from "@/lib/format";

export default function AssetPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = use(params);
  const { data, error, isLoading, isError, refetch } = useAsset(address);
  const status = error instanceof ApiError ? error.status : undefined;

  if (isLoading) return <div aria-busy="true"><h1 className="sr-only">Quote asset</h1><Skeleton className="h-96" /></div>;
  if (isError && (status === 404 || status === 400)) {
    return <div className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground"><h1 className="sr-only">Quote asset</h1>Asset not found in the registry.</div>;
  }
  if (isError || !data) {
    return (
      <div role="alert" className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">
        <h1 className="sr-only">Quote asset</h1>
        This quote asset could not be loaded. No price was filled in.{" "}
        <button type="button" className="rounded-sm underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" onClick={() => void refetch()}>Retry</button>
      </div>
    );
  }
  const a = data.asset;
  const history = data.oracleHistory.map((h) => ({ t: new Date(h.timestamp).getTime(), p: Number(h.priceUsd) }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start gap-4">
        <TokenAvatar symbol={a.symbol} size={56} />
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{a.symbol}</h1>
            {a.type === "STOCK_TOKEN" && <Pill tone="blue">{a.symbol} Stock Token</Pill>}
            <StatusBadge status={a.status} />
            <StatusBadge status={a.verificationLevel} />
          </div>
          <p className="text-sm text-muted-foreground">
            {a.name} · {assetTypeLabel(a.type)} · {a.decimals} decimals
          </p>
          <div className="mt-1 flex flex-wrap gap-3 text-xs text-muted-foreground">
            <span>
              Contract <ExplorerLink value={a.address} kind="token" />
            </span>
            {a.oracle && (
              <span>
                Oracle <ExplorerLink value={a.oracle} />
              </span>
            )}
            <span>Added {timeAgo(a.addedAt)}</span>
          </div>
        </div>
        <div className="text-right">
          <p className="tabular text-2xl font-semibold">{formatUsd(a.priceUsd, false)}</p>
          <p className="text-xs text-muted-foreground">
            Oracle reference · <StatusBadge status={a.oracleStatus} /> {a.oracleUpdatedAt ? timeAgo(a.oracleUpdatedAt) : ""}
          </p>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-4">
        <Card label="Markets" value={formatCount(data.stats.markets)} />
        <Card label="24h volume" value={formatUsd(data.stats.volume24hUsd)} />
        <Card label="Total volume" value={formatUsd(data.stats.volumeTotalUsd)} />
        <Card label="Total liquidity" value={formatUsd(data.stats.liquidityUsd)} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="rounded-md border bg-card">
          <div className="border-b px-3 py-2 text-sm font-semibold">Oracle price history (USD)</div>
          <div className="h-56 p-2">
            {history.length < 2 ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Price history not available for this asset.</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={history}>
                  <YAxis domain={["auto", "auto"]} orientation="right" fontSize={10} stroke="rgba(255,255,255,0.3)" tickFormatter={(v) => formatUsd(v)} width={70} />
                  <Tooltip contentStyle={{ background: "oklch(0.17 0.007 260)", border: "1px solid rgba(255,255,255,0.1)", fontSize: 12 }} labelFormatter={(v) => new Date(Number(v)).toLocaleString()} formatter={(v) => [formatUsd(Number(v)), "Price"]} />
                  <Area dataKey="p" stroke="oklch(0.8 0.14 80)" fill="oklch(0.8 0.14 80 / 0.15)" isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
        <div className="space-y-3">
          <div className="rounded-md border bg-card p-4 text-sm">
            <h3 className="font-semibold">Quote asset health</h3>
            <dl className="mt-2 space-y-1.5 text-xs">
              <KV k="Contract" v={<StatusBadge status={a.verificationLevel} label={a.verificationLevel === "VERIFIED" ? "Verified" : a.verificationLevel} />} />
              <KV k="Oracle" v={<StatusBadge status={a.oracleStatus} />} />
              <KV k="Liquidity" v={data.stats.liquidityUsd >= 100_000 ? "High" : data.stats.liquidityUsd >= 10_000 ? "Medium" : "Low"} />
              <KV k="Registry status" v={<StatusBadge status={a.status} />} />
            </dl>
          </div>
          <div className="rounded-md border bg-card p-4 text-[11px] text-muted-foreground">
            {a.type === "STOCK_TOKEN"
              ? `${a.symbol} Stock Token is issued by a third party and provides economic exposure to the underlying security. DEXOMO composes with the canonical token contract and never issues or mints it. Corporate actions such as splits are reflected through the issuer's on-chain multiplier. Availability and trading may be restricted by jurisdiction.`
              : "Quote assets are curated by the protocol Asset Registry. Reference prices come from the configured oracle and are used for valuation and analytics, not execution."}
          </div>
          <Button asChild className="w-full">
            <Link href={`/launch`}>Launch a token against {a.symbol}</Link>
          </Button>
        </div>
      </div>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Markets using {a.symbol}</h2>
        <MarketTable markets={data.markets} emptyMessage={`No markets are quoted in ${a.symbol} yet.`} />
      </section>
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

function KV({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-muted-foreground">{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}
