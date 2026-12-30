"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { DiscoveryMarketChart } from "@/components/discovery/discovery-chart";
import { CandleChart } from "@/components/candle-chart";
import { GlobalSearch } from "@/components/global-search";
import { Skeleton } from "@/components/ui/skeleton";
import { useChart, useCompare } from "@/hooks/use-api";
import { formatUsd } from "@/lib/format";

export default function ComparePage() {
  return (
    <Suspense>
      <CompareInner />
    </Suspense>
  );
}

function CompareInner() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const search = sp.toString();
  const { data, isLoading, isError, refetch } = useCompare(search);
  const keys = (sp.get("markets") ?? "").split(",").map((item) => item.trim()).filter(Boolean);

  const addKey = (href: string) => {
    const key = keyFromHref(href);
    if (!key || keys.includes(key) || keys.length >= 4) return;
    const next = new URLSearchParams(sp.toString());
    next.set("markets", [...keys, key].join(","));
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  };

  const removeKey = (key: string) => {
    const next = new URLSearchParams(sp.toString());
    const remaining = keys.filter((item) => item !== key);
    if (remaining.length) next.set("markets", remaining.join(","));
    else next.delete("markets");
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Compare markets</h1>
        <p className="text-sm text-muted-foreground">Up to four DEXOMO, V2, or V4 markets. Uniswap V3 is not indexed. Each chart uses its own 1-hour series. Missing values stay blank.</p>
      </div>
      <GlobalSearch onSelect={addKey} />
      {keys.length >= 4 ? <p className="text-xs text-muted-foreground">Four markets is the maximum.</p> : null}
      {!search ? <div className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">Add at least two markets.</div> : null}
      {isLoading ? <Skeleton className="h-64" /> : null}
      {isError ? (
        <div role="alert" className="text-sm text-muted-foreground">
          Comparison could not load. No figures were filled in.{" "}
          <button type="button" className="rounded-sm text-primary underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" onClick={() => void refetch()}>Retry</button>
        </div>
      ) : null}
      {data?.missing?.length ? (
        <div role="status" className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          Missing: {data.missing.join(", ")}
        </div>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2">
        {data?.comparisons.map((market) => (
          <article key={market.identity.marketKey} className="rounded-md border bg-card p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <Link href={detailHref(market.identity)} className="font-semibold hover:underline">{market.pairLabel}</Link>
                <p className="text-xs text-muted-foreground">{market.identity.venueLabel} · {market.identity.marketKey}</p>
              </div>
              {keys.includes(market.identity.marketKey) ? <button type="button" className="text-xs text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" aria-label={`Remove ${market.pairLabel}`} onClick={() => removeKey(market.identity.marketKey)}>Remove</button> : null}
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <KV k="Price" v={dash(market.priceUsd)} note={market.priceUsd ? "Indexed · unverified" : "Price unavailable"} />
              <KV k="Volume 24h" v={market.coverage === "incomplete" && market.volume24hUsd == null ? "Partial" : dash(market.volume24hUsd)} note={market.volume24hUsd ? "Indexed · unverified" : undefined} />
              <KV k="Liquidity" v={dash(market.liquidityUsd)} note={market.liquidityUsd ? "Indexed · unverified" : undefined} />
              <KV k="Liquidity basis" v={basisLabel(market.liquidityBasis)} />
              <KV k="Trades 24h" v={market.trades == null ? "—" : String(market.trades)} />
              <KV k="All indexed trades" v={market.lifetimeTrades == null ? "—" : String(market.lifetimeTrades)} />
              <KV k="Created" v={market.createdAt ? market.createdAt : "—"} />
              <KV k="Coverage" v={market.coverage} />
            </dl>
            <div className="mt-4">
              <CompareChart identity={market.identity} quote={market.pairLabel.split("/")[1]?.trim() || ""} />
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

function CompareChart({ identity, quote }: { identity: { kind: "native" | "external"; chainId: number; venueId: string; pairId: string | null; poolId: string | null }; quote: string }) {
  if (identity.kind === "native" && identity.pairId) return <NativeHourChart pairId={identity.pairId} quote={quote} />;
  if (identity.poolId) return <DiscoveryMarketChart chainId={String(identity.chainId)} venueId={identity.venueId} poolId={identity.poolId} quoteSymbol={quote || "quote"} lockedInterval="1h" />;
  return <p className="text-sm text-muted-foreground">No indexed candles.</p>;
}

function NativeHourChart({ pairId, quote }: { pairId: string; quote: string }) {
  const { data, isLoading, isError, refetch } = useChart(pairId, "1h");
  if (isLoading) return <Skeleton className="h-48" />;
  if (isError) {
    return (
      <p className="text-sm text-muted-foreground">
        Chart could not load.{" "}
        <button type="button" className="rounded-sm text-primary underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" onClick={() => void refetch()}>Retry</button>
      </p>
    );
  }
  const candles = data?.tradeCandles ?? [];
  if (!candles.length) return <p className="py-8 text-center text-sm text-muted-foreground">No indexed candles for 1h.</p>;
  return <div className="h-48"><CandleChart candles={candles} unit="quote" quoteSymbol={quote} volumeSymbol={quote} className="h-full" /></div>;
}

function keyFromHref(href: string): string | null {
  const discovery = href.match(/^\/discovery\/markets\/(\d+)\/([^/]+)\/([^/?#]+)/);
  if (discovery) return `${discovery[1]}:${decodeURIComponent(discovery[2])}:${decodeURIComponent(discovery[3]).toLowerCase()}`;
  const pair = href.match(/^\/pairs\/(0x[0-9a-fA-F]{64})/);
  if (pair) return `46630:pairfi-native:${pair[1].toLowerCase()}`;
  return null;
}

function detailHref(identity: { kind: "native" | "external"; chainId: number; venueId: string; pairId: string | null; poolId: string | null }) {
  if (identity.kind === "native" && identity.pairId) return `/pairs/${identity.pairId}`;
  if (identity.poolId) return `/discovery/markets/${identity.chainId}/${identity.venueId}/${encodeURIComponent(identity.poolId)}`;
  return "/compare";
}

function dash(value: string | null) {
  return value == null || value === "" ? "—" : formatUsd(value, false);
}

function basisLabel(value: string | null) {
  if (value === "pairfi-reserves") return "DEXOMO reserves";
  if (value === "v2-reserves-usd") return "V2 reserve USD";
  if (value === "v3-in-range-usd") return "V3 in-range USD";
  if (value === "v4-liquidity-usd") return "V4 liquidity USD";
  return "—";
}

function KV({ k, v, note }: { k: string; v: string; note?: string }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">{k}</dt>
      <dd className="tabular mt-0.5 break-all">{v}</dd>
      {note ? <p className="mt-0.5 text-[10px] text-muted-foreground">{note}</p> : null}
    </div>
  );
}
