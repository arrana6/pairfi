"use client";

import { Suspense, useCallback } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ApiError, api, type DiscoveryMarketRow } from "@/hooks/use-api";
import { DiscoveryAssetNav } from "@/components/discovery/discovery-asset-nav";
import { DiscoveryMarketChart } from "@/components/discovery/discovery-chart";
import { ExplorerLink } from "@/components/explorer-link";
import { DiscoveryAssetMarkets } from "@/components/terminal/discovery-asset-markets";
import { DiscoveryAssetTrades } from "@/components/terminal/discovery-asset-trades";
import {
  EmptyState,
  LoadingRows,
  StatStrip,
  TerminalSurface,
  UnavailableState,
} from "@/components/terminal-ui";
import { presentLiquidityUsd, screenerRowFreshness } from "@/components/terminal/market-screener-model";
import {
  ASSET_REQUESTED_POOL_MISSING_REASON,
  ASSET_TOKEN_CANDLES_MISSING_REASON,
  ASSET_WINDOWS_MISSING_REASON,
  assetMarketHref,
  discoveryAssetAddress,
  presentAssetMetadataStatus,
  presentAssetPrice,
  presentAssetSupply,
  presentCompleteTradeSum,
  presentCompleteUsdSum,
  presentTrades24h,
  DEX_UNAVAILABLE_LABEL,
  presentPoolDex,
  selectChartMarket,
  uniqueVenueLabels,
  windowsMissingOnAssetPayload,
} from "@/lib/terminal/asset-detail-model";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { formatCount, formatDecimalString, formatUsd, formatUsdPrice } from "@/lib/format";
import { TERMINAL_HOME_HREF } from "@/components/terminal-ui/market-source";

function DiscoveryAssetRecoveryNav() {
  return (
    <nav className="mb-3 flex flex-wrap items-center gap-3 pf-t-xs" aria-label="Token navigation">
      <Link href={TERMINAL_HOME_HREF} className="text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
        ← Terminal
      </Link>
      <Link href="/discovery" className="text-pf-fg-2 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
        Screener
      </Link>
    </nav>
  );
}

function RequestedContract({ address }: { address: string }) {
  return (
    <p className="pf-t-xs m-0 mb-3 text-pf-fg-3">
      Requested contract <ExplorerLink value={address} kind="token" chainId={ROBINHOOD_CHAIN_ID} full />
    </p>
  );
}

function TokenEmptyChartFacts({ market }: { market: DiscoveryMarketRow }) {
  const price = presentAssetPrice(market);
  const trades = presentTrades24h(market);
  const liquidity = presentLiquidityUsd(market);
  const created = market.createdAt?.trim() || null;
  return (
    <dl className="grid gap-1 border border-pf-line bg-pf-ink-0/40 p-3 pf-t-xs">
      <div className="flex justify-between gap-3">
        <dt className="text-pf-fg-3">Selected pool</dt>
        <dd className="m-0 text-right text-pf-fg-1">
          {market.pair} · {presentPoolDex(market)}
        </dd>
      </div>
      <div className="flex justify-between gap-3">
        <dt className="text-pf-fg-3">Pool created</dt>
        <dd className="m-0 text-right text-pf-fg-1">{created ?? "Pool created time unavailable"}</dd>
      </div>
      <div className="flex justify-between gap-3">
        <dt className="text-pf-fg-3">Indexed price</dt>
        <dd className="m-0 text-right text-pf-fg-1">
          {price.usd != null
            ? formatUsdPrice(price.usd)
            : price.quote != null
              ? `${formatDecimalString(price.quote)} ${price.quoteSymbol}`
              : price.reason ?? "No indexed price for this pool."}
        </dd>
      </div>
      <div className="flex justify-between gap-3">
        <dt className="text-pf-fg-3">Liquidity</dt>
        <dd className="m-0 text-right text-pf-fg-1">
          {liquidity.kind === "value" ? formatUsd(liquidity.value) : liquidity.reason}
        </dd>
      </div>
      <div className="flex justify-between gap-3">
        <dt className="text-pf-fg-3">24h trades</dt>
        <dd className="m-0 text-right text-pf-fg-1">
          {trades.kind === "value" ? formatCount(trades.value) : trades.reason}
        </dd>
      </div>
      <p className="m-0 mt-1 text-pf-fg-3">
        A missing candle history does not prove that the pool never traded. These facts are from the selected indexed pool, not a token-level chart.
      </p>
    </dl>
  );
}

function RejectedAddress({ raw }: { raw: string }) {
  const shown = raw.trim().slice(0, 80);
  if (!shown) return null;
  return <p className="pf-t-xs m-0 mb-3 break-all text-pf-fg-3">Requested value {shown}</p>;
}

type DiscoveryAssetResponse = {
  asset: {
    address: string;
    name: string | null;
    symbol: string | null;
    decimals: number | null;
    totalSupply: string | null;
    metadataStatus: string;
  };
  marketCount: number;
  markets: DiscoveryMarketRow[];
};

function DiscoveryAssetWorkspaceInner({ address }: { address: string }) {
  const normalized = discoveryAssetAddress(address);
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { data, error, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ["discovery-asset", normalized ?? address],
    queryFn: ({ signal }) => api<DiscoveryAssetResponse>(`/api/discovery/assets/${normalized}`, { signal }),
    enabled: Boolean(normalized),
    retry: false,
    refetchInterval: 15_000,
  });
  const selectChart = useCallback(
    (marketKey: string) => {
      const params = new URLSearchParams(sp.toString());
      params.set("pool", marketKey);
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, sp],
  );

  if (!normalized) {
    return (
      <TerminalSurface className="min-w-0">
        <h1 className="sr-only">Discovery asset</h1>
        <DiscoveryAssetRecoveryNav />
        <RejectedAddress raw={address} />
        <UnavailableState
          title="Invalid contract address"
          description="That address is not a valid contract address. Nothing was filled in."
        />
      </TerminalSurface>
    );
  }

  if (isLoading) {
    return (
      <TerminalSurface className="min-w-0">
        <h1 className="sr-only">Discovery asset</h1>
        <DiscoveryAssetRecoveryNav />
        <RequestedContract address={normalized} />
        <LoadingRows rows={8} label="Loading token" caption="Fetching the indexed Discovery token. No figures are filled in while this waits." />
      </TerminalSurface>
    );
  }

  const status = error instanceof ApiError ? error.status : undefined;
  if (isError && !data && (status === 404 || status === 400)) {
    return (
      <TerminalSurface className="min-w-0">
        <h1 className="sr-only">Discovery asset</h1>
        <DiscoveryAssetRecoveryNav />
        <RequestedContract address={normalized} />
        <UnavailableState
          title={status === 400 ? "Invalid contract address" : "Asset not found"}
          description={
            status === 400
              ? "That address is not a valid contract address. Nothing was filled in."
              : "Asset not found in the discovery index. Tokens without a market are not scanned chain-wide in this phase."
          }
        />
      </TerminalSurface>
    );
  }

  if ((isError && !data) || !data) {
    return (
      <TerminalSurface className="min-w-0">
        <h1 className="sr-only">Discovery asset</h1>
        <DiscoveryAssetRecoveryNav />
        <RequestedContract address={normalized} />
        <UnavailableState
          title="Token could not load"
          description="This Discovery asset could not be loaded. No price or market was filled in."
          retry={
            <button type="button" className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent" onClick={() => void refetch()}>
              Retry
            </button>
          }
        />
      </TerminalSurface>
    );
  }

  const markets = data.markets ?? [];
  const poolParam = sp.get("pool");
  const chartMarket = selectChartMarket(markets, poolParam);
  const requestedPoolMissing = Boolean(poolParam?.trim()) && markets.length > 0 && chartMarket == null;
  const supply = presentAssetSupply(data.asset.totalSupply, data.asset.decimals);
  const liquidity = presentCompleteUsdSum(markets, "liquidityUsd");
  const volume = presentCompleteUsdSum(markets, "volume24hUsd");
  const trades = presentCompleteTradeSum(markets);
  const venues = uniqueVenueLabels(markets);
  const windowsMissing = markets.some((row) => windowsMissingOnAssetPayload(row));
  const staleRow = markets.map((row) => screenerRowFreshness(row)).find((fresh) => fresh.status === "stale");
  const quoteSymbol = chartMarket?.quote.symbol?.trim() || "quote";
  const chartHref = chartMarket ? assetMarketHref(chartMarket) : null;

  return (
    <TerminalSurface className="mx-auto flex w-full max-w-[var(--pf-shell-max,1400px)] min-w-0 flex-col gap-3 px-3 py-3 md:px-4 md:py-4">
      <nav className="flex flex-wrap items-center gap-3 pf-t-xs" aria-label="Token navigation">
        <Link href={TERMINAL_HOME_HREF} className="text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
          ← Terminal
        </Link>
        <Link href="/discovery" className="text-pf-fg-2 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
          Screener
        </Link>
      </nav>

      <header className="min-w-0 space-y-1 border-b border-pf-line pb-3">
        <p className="pf-t-micro m-0 tracking-[0.12em] text-pf-fg-3">Robinhood Chain · {ROBINHOOD_CHAIN_ID}</p>
        <h1 className="pf-t-xl m-0 font-semibold tracking-tight text-pf-fg-1">{data.asset.symbol ?? "Unknown"}</h1>
        <p className="pf-t-sm m-0 text-pf-fg-2">{data.asset.name ?? "Unnamed token"}</p>
        <p className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pf-t-xs text-pf-fg-3">
          <span>
            Contract <ExplorerLink value={data.asset.address} kind="token" chainId={ROBINHOOD_CHAIN_ID} full />
          </span>
          <span>{presentAssetMetadataStatus(data.asset.metadataStatus)}</span>
          <span>
            {data.marketCount} {data.marketCount === 1 ? "market" : "markets"}
          </span>
          {data.asset.decimals != null ? <span>{data.asset.decimals} decimals</span> : <span>decimals unavailable</span>}
        </p>
      </header>

      <DiscoveryAssetNav address={normalized} active="markets" />

      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isFetching}
          className="pf-t-xs text-pf-accent underline-offset-2 hover:underline disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
        >
          {isFetching ? "Refreshing…" : "Refresh indexed figures"}
        </button>
        {isFetching ? (
          <p role="status" className="pf-t-xs m-0 text-pf-fg-3">
            Rereading the indexed Discovery token. Current figures stay until the request returns.
          </p>
        ) : null}
      </div>
      {isError ? (
        <p role="alert" className="pf-t-xs m-0 flex min-w-0 flex-wrap items-center gap-2 text-pf-fg-2">
          <span>Could not refresh this token. Showing the last indexed read. No figures were filled in.</span>
          <button type="button" onClick={() => void refetch()} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
            Retry
          </button>
        </p>
      ) : null}

      <StatStrip
        label="Indexed token figures"
        columns={4}
        items={[
          {
            id: "supply",
            label: "Supply",
            value: supply.kind === "value" ? formatDecimalString(String(supply.value)) : null,
            reason: supply.kind === "unavailable" ? supply.reason : undefined,
          },
          {
            id: "liq",
            label: "Liquidity",
            value: liquidity.kind === "value" ? formatUsd(liquidity.value) : null,
            reason: liquidity.kind === "unavailable" ? liquidity.reason : undefined,
            sub: "sum of pools that all report USD",
          },
          {
            id: "vol",
            label: "24h volume",
            value: volume.kind === "value" ? formatUsd(volume.value) : null,
            reason: volume.kind === "unavailable" ? volume.reason : undefined,
            sub: "sum of pools that all report USD",
          },
          {
            id: "txns",
            label: "24h txns",
            value: trades.kind === "value" ? formatCount(trades.value) : null,
            reason: trades.kind === "unavailable" ? trades.reason : undefined,
          },
        ]}
      />

      {markets.length > 0 ? (
        <p className="pf-t-xs m-0 text-pf-fg-2">
          {venues.length > 0 && venues.every((label) => label === DEX_UNAVAILABLE_LABEL)
            ? "DEX identification is unavailable for the indexed pools. No venue was invented."
            : `DEX venues indexed for this token: ${venues.join(", ")}. Identification is the venue on each pool, not a safety rating.`}
        </p>
      ) : null}

      {windowsMissing && markets.length > 0 ? (
        <p role="status" className="pf-t-xs m-0 text-pf-fg-3">
          {ASSET_WINDOWS_MISSING_REASON}
        </p>
      ) : null}

      {staleRow ? (
        <p role="status" className="pf-t-xs m-0 text-pf-fg-2">
          At least one pool indexer observation is stale. Listed figures may be out of date.
        </p>
      ) : null}

      {markets.length === 0 ? (
        <>
          <EmptyState
            title="TOKEN DISCOVERED · NO ACTIVE MARKET"
            description="Price and chart are omitted. Tokens without a market are not scanned chain-wide in this phase."
          />
          <DiscoveryAssetTrades market={null} />
        </>
      ) : (
        <>
          <section className="min-w-0 space-y-2" aria-label="Pool chart">
            <div className="flex min-w-0 flex-wrap items-end justify-between gap-2">
              <div className="min-w-0">
                <h2 className="pf-t-sm m-0 font-semibold text-pf-fg-1">Pool chart</h2>
                <p className="pf-t-xs m-0 text-pf-fg-3">
                  {requestedPoolMissing
                    ? ASSET_REQUESTED_POOL_MISSING_REASON
                    : chartMarket
                      ? `Indexed candles for ${chartMarket.pair} on ${presentPoolDex(chartMarket)}. ${ASSET_TOKEN_CANDLES_MISSING_REASON}`
                      : ASSET_TOKEN_CANDLES_MISSING_REASON}
                </p>
              </div>
              {chartHref ? (
                <Link href={chartHref} className="pf-t-xs text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
                  Open pool
                </Link>
              ) : null}
            </div>
            {requestedPoolMissing ? (
              <EmptyState
                title="Requested pool is not indexed for this token"
                description={ASSET_REQUESTED_POOL_MISSING_REASON}
                compact
              />
            ) : chartMarket ? (
              <DiscoveryMarketChart
                chainId={String(chartMarket.chainId)}
                venueId={chartMarket.venueId}
                poolId={chartMarket.poolId}
                quoteSymbol={quoteSymbol}
                className="h-[min(56dvh,24rem)]"
                emptyDetail={<TokenEmptyChartFacts market={chartMarket} />}
              />
            ) : null}
          </section>

          <section className="min-w-0 space-y-2">
            <h2 className="pf-t-sm m-0 font-semibold text-pf-fg-1">Indexed pools</h2>
            <p className="pf-t-xs m-0 text-pf-fg-3">
              Open a row for pool detail, trades, and window metrics. Chart selects which pool candles are shown. No pool is ranked as primary.
            </p>
            <DiscoveryAssetMarkets
              markets={markets}
              chartMarketKey={chartMarket?.marketKey ?? null}
              onSelectChart={selectChart}
            />
          </section>

          {requestedPoolMissing ? (
            <EmptyState
              title="No trades for the requested pool"
              description={ASSET_REQUESTED_POOL_MISSING_REASON}
              compact
            />
          ) : (
            <DiscoveryAssetTrades market={chartMarket} />
          )}
        </>
      )}
    </TerminalSurface>
  );
}

export function DiscoveryAssetWorkspace({ address }: { address: string }) {
  return (
    <Suspense
      fallback={
        <TerminalSurface className="min-w-0">
          <DiscoveryAssetRecoveryNav />
          <LoadingRows rows={8} label="Loading token" caption="Loading. No token figures are filled in while this waits." />
        </TerminalSurface>
      }
    >
      <DiscoveryAssetWorkspaceInner address={address} />
    </Suspense>
  );
}
