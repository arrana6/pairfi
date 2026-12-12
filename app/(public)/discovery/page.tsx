"use client";

import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useDiscoveryMarkets, useDiscoveryStatus, type DiscoveryMarketRow } from "@/hooks/use-api";
import { VenueBadge } from "@/components/discovery/venue-badge";
import { ClientTime } from "@/components/client-time";
import { Skeleton } from "@/components/ui/skeleton";
import { formatUsd, shortAddress } from "@/lib/format";

export default function DiscoveryPage() {
  return (
    <Suspense>
      <DiscoveryInner />
    </Suspense>
  );
}

function DiscoveryInner() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const venue = sp.get("venue") ?? undefined;
  const onlyNew = sp.get("new") === "1";
  const q = sp.get("q") ?? "";
  const [draft, setDraft] = useState(q);
  const { data, isLoading, isError } = useDiscoveryMarkets({
    venue,
    base: sp.get("base") ?? undefined,
    quote: sp.get("quote") ?? undefined,
    cursor: sp.get("cursor") ?? undefined,
    q: q || undefined,
    sort: "new",
    new: onlyNew ? "1" : undefined,
  });
  const status = useDiscoveryStatus();
  const markets = data?.markets ?? [];

  const href = (next: Record<string, string | undefined>) => {
    const params = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(next)) {
      if (!v) params.delete(k);
      else params.set(k, v);
    }
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };

  const counts = useMemo(() => {
    const raw = status.data as { markets?: number; assets?: number; swaps?: number } | undefined;
    return raw;
  }, [status.data]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="kicker">Internal preview</p>
          <h1 className="text-2xl font-semibold tracking-tight">Robinhood pool catalog</h1>
          <p className="text-sm text-muted-foreground">
            Pool-level view of on-chain markets on Robinhood Chain Mainnet · 4663. External venues are labeled and are not PairFi launches. Trading is not enabled. The combined board is on <Link href="/" className="text-primary">Terminal</Link>.
          </p>
        </div>
        <p className="text-xs text-muted-foreground">
          {counts ? `${counts.markets ?? "—"} markets · ${counts.assets ?? "—"} assets · ${counts.swaps ?? "—"} swaps` : ""}
          {freshnessNote(status.data)}
        </p>
      </div>

      {data?.nextCursor && <Link className="text-xs text-primary" href={href({cursor:data.nextCursor})}>Next pools →</Link>}
      <div className="flex flex-wrap items-center gap-2">
        <Link href={href({ new: undefined, venue: undefined })} className={chip(!onlyNew && !venue)}>
          All
        </Link>
        <Link href={href({ new: "1" })} className={chip(onlyNew)}>
          New markets
        </Link>
        <Link href={href({ venue: "uniswap-v4", new: undefined })} className={chip(venue === "uniswap-v4")}>
          Uniswap V4
        </Link>
        <Link href={href({ venue: "uniswap-v2", new: undefined })} className={chip(venue === "uniswap-v2")}>
          Uniswap V2
        </Link>
        <form
          className="ml-auto"
          onSubmit={(e) => {
            e.preventDefault();
            router.push(href({ q: draft.trim() || undefined }));
          }}
        >
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Search symbol, name, token or pool"
            className="h-8 w-72 rounded-md border bg-transparent px-2 text-sm"
          />
        </form>
      </div>

      {isError ? (
        <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
          Discovery data is empty or the local DB is not migrated yet. Run the read-only discovery indexer against a 4663 RPC after applying the additive migration.
        </div>
      ) : (
        <DiscoveryTable markets={isLoading ? undefined : markets} loading={isLoading} />
      )}
    </div>
  );
}

function freshnessNote(data: unknown): string {
  if (!data || typeof data !== "object" || !("freshness" in data)) return "";
  const freshness = (data as { freshness?: { classification?: string; headPublicationEnabled?: boolean } }).freshness;
  if (!freshness?.classification) return "";
  return freshness.headPublicationEnabled
    ? ` · freshness ${freshness.classification}`
    : ` · freshness ${freshness.classification}; chain head is not published`;
}

function chip(active: boolean) {
  return `rounded-md border px-2.5 py-1.5 text-xs ${active ? "bg-white/5 border-primary/40" : "bg-card hover:border-primary/40"}`;
}

function DiscoveryTable({ markets, loading }: { markets?: DiscoveryMarketRow[]; loading?: boolean }) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full min-w-[960px] text-sm">
        <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-muted-foreground">
          <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left [&>th]:font-medium">
            <th>Pair</th>
            <th>Venue</th>
            <th className="!text-right">Price</th>
            <th className="!text-right">Liquidity</th>
            <th className="!text-right">Volume</th>
            <th className="!text-right">Trades</th>
            <th className="!text-right">Age</th>
          </tr>
        </thead>
        <tbody>
          {loading &&
            Array.from({ length: 6 }).map((_, i) => (
              <tr key={i} className="border-t">
                <td colSpan={7} className="px-3 py-2.5">
                  <Skeleton className="h-6 w-full" />
                </td>
              </tr>
            ))}
          {!loading && markets?.length === 0 && (
            <tr className="border-t">
              <td colSpan={7} className="px-3 py-10 text-center text-muted-foreground">
                No discovered markets yet. This page shows real indexed data only.
              </td>
            </tr>
          )}
          {markets?.map((m) => (
            <tr key={m.marketKey} className="border-t hover:bg-white/[0.02]">
              <td className="px-3 py-2">
                <Link href={`/discovery/markets/${m.chainId}/${m.venueId}/${m.poolId}`} className="leading-tight">
                  <p className="font-medium">{m.pair}</p>
                  <p className="text-[11px] text-muted-foreground">{shortAddress(m.base.address, 6)}</p>
                </Link>
              </td>
              <td className="px-3">
                <VenueBadge classification={m.classification} venueName={m.venueName} />
              </td>
              <td className="tabular px-3 text-right">{m.priceUsd ? formatUsd(m.priceUsd, false) : m.priceQuote ?? "—"}</td>
              <td className="tabular px-3 text-right">{m.liquidityUsd ? formatUsd(m.liquidityUsd) : m.liquidity ?? "—"}</td>
              <td className="tabular px-3 text-right">{m.volume24hUsd ? formatUsd(m.volume24hUsd) : "—"}</td>
              <td className="tabular px-3 text-right">{m.tradeCount}</td>
              <td className="tabular px-3 text-right text-muted-foreground">
                <ClientTime date={m.createdAt} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
