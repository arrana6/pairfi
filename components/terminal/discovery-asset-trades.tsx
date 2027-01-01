"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import type { DiscoveryMarketRow, DiscoverySwapRow } from "@/hooks/use-api";
import { fetchDiscoverySwaps } from "@/hooks/use-api";
import { ClientTime } from "@/components/client-time";
import { ExplorerLink } from "@/components/explorer-link";
import { PriceText } from "@/components/terminal/token-metric-ribbon";
import { EmptyState, LoadingRows, MetricValue, UnavailableState } from "@/components/terminal-ui";
import {
  ASSET_NO_MARKET_TRADES_REASON,
  ASSET_TOKEN_TRADES_MISSING_REASON,
  assetMarketHref,
} from "@/lib/terminal/asset-detail-model";
import { tokenAmount } from "@/lib/discovery/terminal";
import { mulPrice } from "@/lib/discovery/pricing";
import { formatDecimalString, formatUsd } from "@/lib/format";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { cn } from "@/lib/utils";

const FOCUS_RING =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent";

function missingTradeValue(reason: string) {
  return <MetricValue value={null} reason={reason} size="sm" />;
}

function swapPriceCell(swap: DiscoverySwapRow, quoteSymbol: string) {
  if (swap.priceUsd != null) return <PriceText price={{ value: swap.priceUsd, unit: "usd" }} />;
  if (swap.priceQuote) return <PriceText price={{ value: swap.priceQuote, unit: "quote", symbol: quoteSymbol }} />;
  return missingTradeValue("No indexed price for this trade.");
}

function SideCell({ side }: { side: string }) {
  const value = side.toUpperCase();
  return (
    <span className={cn("font-medium", value === "BUY" ? "text-pf-up" : value === "SELL" ? "text-pf-down" : "text-pf-fg-1")}>
      {value === "BUY" ? "Buy" : value === "SELL" ? "Sell" : side}
    </span>
  );
}

export function DiscoveryAssetTradesView({
  pair,
  poolHref,
  loading,
  failed,
  stale,
  swaps,
  hasMore,
  loadingMore,
  loadMoreError,
  onRetry,
  onLoadMore,
  baseSymbol,
  quoteSymbol,
  baseDecimals,
  chainId,
  noMarket,
}: {
  pair: string | null;
  poolHref: string | null;
  loading: boolean;
  failed: boolean;
  stale: boolean;
  swaps: readonly DiscoverySwapRow[];
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError: string | null;
  onRetry: () => void;
  onLoadMore: () => void;
  baseSymbol: string;
  quoteSymbol: string;
  baseDecimals: number | null;
  chainId: number;
  noMarket: boolean;
}) {
  return (
    <section className="min-w-0 space-y-2" aria-label="Indexed trades">
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h2 className="pf-t-sm m-0 font-semibold text-pf-fg-1">Indexed trades</h2>
          <p className="pf-t-xs m-0 text-pf-fg-3">
            {noMarket
              ? ASSET_NO_MARKET_TRADES_REASON
              : pair
                ? `Retained swaps for ${pair}. ${ASSET_TOKEN_TRADES_MISSING_REASON}`
                : ASSET_TOKEN_TRADES_MISSING_REASON}
          </p>
        </div>
        {poolHref ? (
          <Link href={poolHref} className={`pf-t-xs text-pf-accent underline-offset-2 hover:underline ${FOCUS_RING}`}>
            Open pool trades
          </Link>
        ) : null}
      </div>

      {noMarket ? (
        <EmptyState compact title="No indexed trades" description={ASSET_NO_MARKET_TRADES_REASON} />
      ) : loading ? (
        <LoadingRows
          rows={4}
          label="Loading trades"
          caption="Fetching retained swaps for the selected pool. No trades are filled in while this waits."
        />
      ) : failed ? (
        <UnavailableState
          compact
          title="Trades could not load"
          description="Retained swaps for the selected pool could not be loaded. No trades were invented."
          retry={
            <button type="button" onClick={onRetry} className={`pf-t-sm text-pf-accent underline-offset-2 hover:underline ${FOCUS_RING}`}>
              Retry
            </button>
          }
        />
      ) : (
        <>
          {stale ? (
            <p role="alert" className="pf-t-xs m-0 flex min-w-0 flex-wrap items-center gap-2 text-pf-fg-2">
              <span>Could not refresh trades. Showing the last indexed read. No trades were invented.</span>
              <button type="button" onClick={onRetry} className={`pf-t-sm text-pf-accent underline-offset-2 hover:underline ${FOCUS_RING}`}>
                Retry
              </button>
            </p>
          ) : null}
          {swaps.length === 0 ? (
            <EmptyState
              compact
              title="No indexed trades"
              description="No indexed trades for this pool. That is not proof it never traded on-chain."
            />
          ) : (
            <div className="min-w-0 space-y-3">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[36rem] whitespace-nowrap border-collapse pf-t-xs">
                  <caption className="sr-only">Indexed trades for the selected pool</caption>
                  <thead>
                    <tr className="border-b border-pf-line text-left pf-t-micro uppercase tracking-wider text-pf-fg-3">
                      {["Time", "Side", "Price", "Amount", "USD value", "Wallet", "Tx"].map((header) => (
                        <th key={header} scope="col" className="px-2 py-2 font-medium">
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {swaps.map((swap) => {
                      const amount = tokenAmount(swap.baseAmount, baseDecimals);
                      const usd = amount != null && swap.priceUsd != null ? formatUsd(mulPrice(amount, swap.priceUsd)) : null;
                      return (
                        <tr key={swap.id} className="border-b border-pf-line last:border-0">
                          <td className="px-2 py-2.5">
                            <ClientTime date={swap.timestamp} />
                          </td>
                          <td className="px-2 py-2.5">
                            <SideCell side={swap.side} />
                          </td>
                          <td className="px-2 py-2.5">{swapPriceCell(swap, quoteSymbol)}</td>
                          <td className="px-2 py-2.5 font-mono tabular-nums">
                            {amount != null
                              ? `${formatDecimalString(amount)} ${baseSymbol}`
                              : missingTradeValue("Token amount unavailable for this trade.")}
                          </td>
                          <td className="px-2 py-2.5 font-mono tabular-nums">
                            {usd ??
                              missingTradeValue(
                                swap.priceUsd == null
                                  ? "USD value unavailable. This trade has no indexed USD price."
                                  : "USD value unavailable. Token amount could not be read.",
                              )}
                          </td>
                          <td className="px-2 py-2.5">
                            {swap.trader ? (
                              <ExplorerLink value={swap.trader} kind="address" chainId={chainId} />
                            ) : (
                              missingTradeValue("Wallet unavailable for this trade.")
                            )}
                          </td>
                          <td className="px-2 py-2.5">
                            <ExplorerLink value={swap.txHash} kind="tx" chainId={chainId} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {hasMore ? (
                <button
                  type="button"
                  onClick={onLoadMore}
                  disabled={loadingMore}
                  className={`inline-flex h-9 items-center justify-center rounded-[var(--pf-radius)] border border-pf-line px-3 pf-t-xs font-medium text-pf-fg-2 disabled:opacity-50 ${FOCUS_RING}`}
                >
                  {loadingMore ? "Loading…" : "Load more trades"}
                </button>
              ) : null}
              {loadMoreError ? (
                <p role="alert" className="pf-t-xs m-0 flex min-w-0 flex-wrap items-center gap-2 text-pf-down">
                  <span>{loadMoreError}</span>
                  <button
                    type="button"
                    onClick={onLoadMore}
                    disabled={loadingMore || !hasMore}
                    className={`pf-t-sm text-pf-accent underline-offset-2 hover:underline disabled:opacity-50 ${FOCUS_RING}`}
                  >
                    Retry
                  </button>
                </p>
              ) : null}
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function DiscoveryAssetTrades({ market }: { market: DiscoveryMarketRow | null }) {
  const poolHref = market ? assetMarketHref(market) : null;
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["discovery-asset-swaps", market?.chainId, market?.venueId, market?.poolId],
    queryFn: ({ signal }) =>
      fetchDiscoverySwaps({
        chainId: String(market!.chainId),
        venueId: market!.venueId,
        poolId: market!.poolId,
        limit: 50,
        signal,
      }),
    enabled: Boolean(market),
    retry: false,
    refetchInterval: 15_000,
  });
  const [extra, setExtra] = useState<DiscoverySwapRow[]>([]);
  const [cursorOverride, setCursorOverride] = useState<string | null | undefined>(undefined);
  const [pageSource, setPageSource] = useState(data);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  if (pageSource !== data) {
    setPageSource(data);
    setExtra([]);
    setCursorOverride(undefined);
    setLoadMoreError(null);
  }

  const swaps = [...(data?.swaps ?? []), ...extra];
  const nextCursor = cursorOverride === undefined ? (data?.nextCursor ?? null) : cursorOverride;

  async function loadMore() {
    if (!market || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const page = await fetchDiscoverySwaps({
        chainId: String(market.chainId),
        venueId: market.venueId,
        poolId: market.poolId,
        cursor: nextCursor,
      });
      setExtra((current) => {
        const seen = new Set([...(data?.swaps ?? []), ...current].map((row) => row.id));
        return [...current, ...page.swaps.filter((row) => !seen.has(row.id))];
      });
      setCursorOverride(page.nextCursor);
    } catch {
      setLoadMoreError("Could not load more trades. Existing rows were kept. No trades were invented.");
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <DiscoveryAssetTradesView
      pair={market?.pair ?? null}
      poolHref={poolHref}
      loading={Boolean(market) && isLoading && !data}
      failed={Boolean(market) && isError && !data}
      stale={Boolean(market) && isError && Boolean(data)}
      swaps={swaps}
      hasMore={Boolean(nextCursor)}
      loadingMore={loadingMore}
      loadMoreError={loadMoreError}
      onRetry={() => void refetch()}
      onLoadMore={() => void loadMore()}
      baseSymbol={market?.base.symbol?.trim() || "Token"}
      quoteSymbol={market?.quote.symbol?.trim() || "quote"}
      baseDecimals={market?.base.decimals ?? null}
      chainId={market?.chainId ?? ROBINHOOD_CHAIN_ID}
      noMarket={!market}
    />
  );
}
