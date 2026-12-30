"use client";

import { Suspense, use } from "react";
import Link from "next/link";
import { ApiError, useToken } from "@/hooks/use-api";
import { tokenIndexMessage, tokenIndexView } from "@/lib/product/token-index-state";
import { useTransactionWallet } from "@/hooks/use-transaction-wallet";
import { TokenAvatar } from "@/components/token-avatar";
import { MarketTable } from "@/components/market-table";
import { ExplorerLink } from "@/components/explorer-link";
import { Pill } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { SecondaryPairHandoff } from "@/components/secondary-pair-handoff";
import { TokenSocialLinks } from "@/components/token-socials";
import { descriptionText, sanitizeLogoUrl } from "@/lib/token-links";
import { formatCount, formatUsd, timeAgo } from "@/lib/format";
import { INDEXING_WAIT_MESSAGE, resolveTokenIndexingGate } from "@/lib/indexer/token-lookup";
import { VenueBadge } from "@/components/discovery/venue-badge";
import { MarketCommandCenter } from "@/components/terminal/market-command";

export default function TokenAssetPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = use(params);
  const { data, isLoading, isError, error, refetch } = useToken(address);
  const { address: wallet, isConnected } = useTransactionWallet();

  if (isLoading) return <div aria-busy="true"><h1 className="sr-only">Token</h1><Skeleton className="h-96" /></div>;
  const lookup = tokenIndexView({
    addressShape: /^0x[0-9a-fA-F]{40}$/.test(address),
    error: isError,
    errorCode: error instanceof ApiError ? error.code : null,
    hasRecord: Boolean(data?.token),
  });
  if (lookup !== "ready" || !data) {
    const gate = resolveTokenIndexingGate({ loading: false, tokenFound: lookup === "ready", knownOnchain: false });
    return (
      <div role="status" className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">
        <h1 className="sr-only">Token</h1>
        <p>{tokenIndexMessage(lookup === "ready" ? "unavailable" : lookup)}</p>
        {gate === "INDEXING" ? <p className="mt-2">{INDEXING_WAIT_MESSAGE}</p> : null}
        {isError && lookup === "unavailable" ? (
          <button type="button" className="mt-3 rounded-sm underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" onClick={() => void refetch()}>Retry</button>
        ) : null}
      </div>
    );
  }

  const t = data.token;
  const isCreator = isConnected && wallet && wallet.toLowerCase() === t.creator.toLowerCase();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start gap-4">
        <TokenAvatar symbol={t.symbol} logoUrl={sanitizeLogoUrl(t.logoUrl)} size={56} />
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{t.symbol}</h1>
            <Pill tone="neutral">Asset</Pill>
          </div>
          <p className="text-sm text-muted-foreground">{t.name}</p>
          <p className="mt-1 max-w-2xl text-xs text-muted-foreground">DEXOMO token record. Robinhood discovered markets, when listed below, are chain 4663 and stay separate from native 46630 markets.</p>
          <div className="mt-1 flex flex-wrap gap-3 text-xs text-muted-foreground">
            <span>
              Token CA <ExplorerLink value={t.address} kind="token" />
            </span>
            <span>
              Creator <ExplorerLink value={t.creator} />
            </span>
            <span>Launched {timeAgo(t.createdAt)}</span>
          </div>
          <TokenSocialLinks fields={t} className="mt-2" />
        </div>
        <div className="flex flex-col gap-2">
          {data.pairFiNative !== false && isCreator && (
            <Button asChild variant="outline" size="sm">
              <Link href="/creator">Creator dashboard</Link>
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <Stat label="Markets" value={formatCount(data.stats.markets)} />
        <Stat label="24h volume" value={formatUsd(data.stats.volume24hUsd)} />
        <Stat label="Liquidity" value={formatUsd(data.stats.liquidityUsd)} />
      </div>

      <p className="max-w-3xl whitespace-pre-line text-sm text-muted-foreground">{descriptionText(t.description)}</p>

      <section>
        <h2 className="mb-2 text-lg font-semibold">Markets</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          One token contract can have multiple markets. Select a specific pair — no market is chosen automatically.
        </p>
        {data.markets.length > 0 && <MarketTable markets={data.markets} emptyMessage="No DEXOMO markets indexed for this token." />}
        {(data.discoveredMarkets?.length ?? 0) > 0 && (
          <div className="mt-4 space-y-2">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">Robinhood discovered markets</p>
            {data.discoveredMarkets!.map((m) => (
              <Link
                key={m.marketKey}
                href={`/discovery/markets/${m.chainId}/${m.venueId}/${m.poolId}`}
                className="flex items-center justify-between rounded-md border bg-card p-3"
              >
                <div>
                  <p className="font-medium">{m.pair}</p>
                  <VenueBadge classification={m.classification} venueName={m.venueName} venueId={m.venueId} />
                </div>
                <p className="text-right text-sm">
                  {m.priceUsd ? formatUsd(m.priceUsd, false) : m.priceQuote ? `${m.priceQuote} ${m.quote.symbol ?? "quote"} · USD unavailable` : "—"}
                  <span className="mt-0.5 block text-[10px] text-muted-foreground">{m.priceUsd ? "Indexed · unverified" : m.priceQuote ? "Quote price · USD unavailable" : "Price unavailable"}</span>
                </p>
              </Link>
            ))}
          </div>
        )}
        {data.markets.length === 0 && (data.discoveredMarkets?.length ?? 0) === 0 && (
          <p className="rounded-md border border-dashed p-6 text-sm text-muted-foreground">No markets indexed for this token.</p>
        )}
      </section>

      <MarketCommandCenter baseToken={t.address} quoteAsset={null} pairId={null} social={t} />

      {data.pairFiNative !== false && isCreator && (
        <div id="secondary-pairs" className="scroll-mt-28">
          <Suspense fallback={<p className="text-sm text-muted-foreground">Loading secondary pair…</p>}>
            <SecondaryPairHandoff
              tokenAddress={t.address}
              tokenSymbol={t.symbol}
              existingQuotes={data.markets.map((m) => m.quote.address.toLowerCase())}
              primaryGraduated={data.markets.some((m) => m.isPrimary && m.status === "GRADUATED")}
              indexedToken
              onDone={() => refetch()}
            />
          </Suspense>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-card px-4 py-3">
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="tabular mt-1 text-xl font-semibold">{value}</p>
    </div>
  );
}
