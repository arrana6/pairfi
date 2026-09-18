"use client";

import { use } from "react";
import Link from "next/link";
import { useDiscoveryMarket } from "@/hooks/use-api";
import { VenueBadge } from "@/components/discovery/venue-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { Skeleton } from "@/components/ui/skeleton";
import { formatUsd, shortAddress } from "@/lib/format";
import { ClientTime } from "@/components/client-time";

export default function DiscoveryMarketPage({
  params,
}: {
  params: Promise<{ chainId: string; venueId: string; poolId: string }>;
}) {
  const { chainId, venueId, poolId } = use(params);
  const { data, isLoading, isError } = useDiscoveryMarket(chainId, venueId, poolId);

  if (isLoading) return <Skeleton className="h-96" />;
  if (isError || !data) {
    return <p className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">Market not found in the discovery index.</p>;
  }
  const m = data.market;
  return (
    <div className="space-y-5">
      <Link href="/discovery" className="text-xs text-primary hover:underline">
        ← Discovery
      </Link>
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{m.pair}</h1>
            <VenueBadge classification={m.classification} venueName={m.venueName} />
          </div>
          <p className="text-sm text-muted-foreground">
            {m.venueName} · {m.classification} · not a PairFi launch unless labeled PAIRFI
          </p>
          <div className="mt-1 flex flex-wrap gap-3 text-xs text-muted-foreground">
            <span>Pool {shortAddress(m.poolId, 8)}</span>
            <span>
              Base <ExplorerLink value={m.base.address} kind="token" />
              {" · "}
              <Link href={`/discovery/assets/${m.base.address}/graph`} className="hover:underline">
                Pair Graph
              </Link>
            </span>
            <span>
              Quote <ExplorerLink value={m.quote.address} kind="token" />
              {" · "}
              <Link href={`/discovery/assets/${m.quote.address}/graph`} className="hover:underline">
                Pair Graph
              </Link>
            </span>
          </div>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-4">
        <Stat label="Price" value={m.priceUsd ? formatUsd(m.priceUsd, false) : m.priceQuote ?? "—"} />
        <Stat label="Liquidity" value={m.liquidityUsd ? formatUsd(m.liquidityUsd) : m.liquidity ?? "—"} />
        <Stat label="Trades" value={String(m.tradeCount)} />
        <Stat label="Created" value={<ClientTime date={m.createdAt} />} />
      </div>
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
                    No indexed swaps yet for this market.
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
                    <ExplorerLink value={s.txHash} kind="tx" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <p className="text-xs text-muted-foreground">Buy/Sell routing is not available in this milestone.</p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-md border bg-card p-3">
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-medium">{value}</p>
    </div>
  );
}
