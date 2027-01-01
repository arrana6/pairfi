"use client";

import Link from "next/link";
import { useDiscoveryMarkets, type DiscoveryMarketRow } from "@/hooks/use-api";
import { formatCount, formatUsd, formatUsdPrice } from "@/lib/format";
import {
  ChangeCell,
  EmptyState,
  LoadingRows,
  MetricValue,
  PanelHeader,
  UnavailableState,
} from "@/components/terminal-ui";
import {
  present24hChange,
  present24hVolumeUsd,
  presentLiquidityUsd,
  screenerPairSymbols,
} from "@/components/terminal/market-screener-model";
import { presentPoolDex } from "@/lib/terminal/asset-detail-model";
import {
  OVERVIEW_PAGE_NOTE,
  RANKING_UNAVAILABLE_OVERVIEW,
  discoveryAssetHref,
  overviewMarketHref,
  overviewRowsForBoard,
  presentTrades24h,
  rankOverviewActivity,
  rankOverviewLiquidity,
} from "@/components/terminal/market-overview-model";

type BoardId = "trending" | "gainers" | "losers" | "volume";

function OverviewRow({
  row,
  metric,
}: {
  row: DiscoveryMarketRow;
  metric: "change" | "volume" | "liquidity" | "trades";
}) {
  const { baseSymbol, quoteSymbol } = screenerPairSymbols(row);
  const marketHref = overviewMarketHref(row);
  const assetHref = discoveryAssetHref(row.base?.address);
  const quoteHref = discoveryAssetHref(row.quote?.address);
  const change = present24hChange(row);
  const volume = present24hVolumeUsd(row);
  const liquidity = presentLiquidityUsd(row);
  const trades = presentTrades24h(row);

  return (
    <li className="flex min-w-0 items-center justify-between gap-3 border-b border-pf-line py-2 last:border-b-0">
      <div className="min-w-0">
        {marketHref ? (
          <Link
            href={marketHref}
            aria-label={`${baseSymbol} / ${quoteSymbol}, open market`}
            className="block truncate pf-t-sm font-medium text-pf-fg-1 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
          >
            {baseSymbol}
            <span className="text-pf-fg-3"> / {quoteSymbol}</span>
          </Link>
        ) : (
          <p className="m-0 truncate pf-t-sm font-medium text-pf-fg-1">
            {baseSymbol}
            <span className="text-pf-fg-3"> / {quoteSymbol}</span>
          </p>
        )}
        <p className="m-0 truncate pf-t-xs text-pf-fg-3">
          {presentPoolDex(row)}
          {assetHref ? (
            <>
              {" · "}
              <Link
                href={assetHref}
                aria-label={`Open ${baseSymbol} token detail`}
                className="text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
              >
                {baseSymbol} token
              </Link>
            </>
          ) : null}
          {quoteHref ? (
            <>
              {" · "}
              <Link
                href={quoteHref}
                aria-label={`Open ${quoteSymbol} quote token detail`}
                className="text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
              >
                {quoteSymbol} token
              </Link>
            </>
          ) : null}
        </p>
      </div>
      <div className="shrink-0 text-right">
        {metric === "change" ? (
          <ChangeCell
            value={change.kind === "value" ? change.value : null}
            reason={change.kind === "unavailable" ? change.reason : undefined}
          />
        ) : null}
        {metric === "volume" ? (
          <MetricValue
            value={volume.kind === "value" ? formatUsd(volume.value) : null}
            reason={volume.kind === "unavailable" ? volume.reason : undefined}
            size="sm"
          />
        ) : null}
        {metric === "liquidity" ? (
          <MetricValue
            value={liquidity.kind === "value" ? formatUsd(liquidity.value) : null}
            reason={liquidity.kind === "unavailable" ? liquidity.reason : undefined}
            size="sm"
          />
        ) : null}
        {metric === "trades" ? (
          <MetricValue
            value={trades.kind === "value" ? formatCount(trades.value) : null}
            reason={trades.kind === "unavailable" ? trades.reason : undefined}
            size="sm"
          />
        ) : null}
        <p className="m-0 pf-t-xs text-pf-fg-3">
          <MetricValue
            value={row.priceUsd != null ? formatUsdPrice(row.priceUsd) : null}
            reason={row.priceUsd == null ? "No USD price for this pool yet." : undefined}
            size="sm"
            tone="muted"
          />
        </p>
      </div>
    </li>
  );
}

function OverviewPanel({
  title,
  description,
  href,
  loading,
  unavailable,
  stale,
  rankingUnavailable,
  withholdUnranked,
  rows,
  metric,
  emptyTitle,
  onRetry,
}: {
  title: string;
  description: string;
  href: string;
  loading: boolean;
  unavailable: boolean;
  stale?: boolean;
  rankingUnavailable?: boolean;
  withholdUnranked?: boolean;
  rows: readonly DiscoveryMarketRow[];
  metric: "change" | "volume" | "liquidity" | "trades";
  emptyTitle: string;
  onRetry?: () => void;
}) {
  return (
    <section className="min-w-0 border border-pf-line bg-pf-ink-1 px-3 py-2">
      <PanelHeader
        title={title}
        description={description}
        level={3}
        actions={
          <Link href={href} className="pf-t-xs text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
            Open board
          </Link>
        }
      />
      {loading ? <LoadingRows rows={4} label={`Loading ${title}`} caption="Loading. No figures are filled in while this waits." /> : null}
      {!loading && stale && !unavailable ? (
        <p role="alert" className="pf-t-xs m-0 mt-2 flex min-w-0 flex-wrap items-center gap-2 text-pf-fg-2">
          <span>Could not refresh this board. Showing the last indexed read. No figures were filled in.</span>
          {onRetry ? (
            <button type="button" onClick={onRetry} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
              Retry
            </button>
          ) : null}
        </p>
      ) : null}
      {!loading && unavailable ? (
        <UnavailableState
          compact
          title={`${title} unavailable`}
          description="Could not load Robinhood Chain pools. No figures were filled in."
          retry={
            onRetry ? (
              <button type="button" onClick={onRetry} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
                Retry
              </button>
            ) : undefined
          }
        />
      ) : null}
      {!loading && !unavailable && rankingUnavailable ? (
        <p role="status" className="pf-t-xs m-0 mt-2 text-pf-fg-3">
          {RANKING_UNAVAILABLE_OVERVIEW}
        </p>
      ) : null}
      {!loading && !unavailable && withholdUnranked ? (
        <EmptyState compact title={`${title} ranking unavailable`} description="Unranked markets are not listed on this board." />
      ) : null}
      {!loading && !unavailable && !withholdUnranked && rows.length === 0 ? (
        <EmptyState compact title={emptyTitle} description="Nothing was invented for this list." />
      ) : null}
      {!loading && !unavailable && !withholdUnranked && rows.length > 0 ? (
        <ul className="m-0 mt-1 list-none p-0">
          {rows.map((row) => (
            <OverviewRow key={row.marketKey} row={row} metric={metric} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function useBoard(board: BoardId) {
  return useDiscoveryMarkets({
    limit: "6",
    sort: "new",
    board,
  });
}

/** Market overview fed only by existing Discovery list reads. */
export function MarketOverview() {
  const trending = useBoard("trending");
  const gainers = useBoard("gainers");
  const losers = useBoard("losers");
  const volume = useBoard("volume");
  const catalog = useDiscoveryMarkets({ limit: "20", sort: "new" });

  const trendingView = overviewRowsForBoard(trending.data?.markets, trending.data?.ranking, "trending");
  const gainersView = overviewRowsForBoard(gainers.data?.markets, gainers.data?.ranking, "gainers");
  const losersView = overviewRowsForBoard(losers.data?.markets, losers.data?.ranking, "losers");
  const volumeView = overviewRowsForBoard(volume.data?.markets, volume.data?.ranking, "volume");
  const catalogRows = catalog.data?.markets ?? [];
  const liquidityRows = rankOverviewLiquidity(catalogRows);
  const activityRows = rankOverviewActivity(catalogRows);

  return (
    <section aria-label="Market overview" className="flex min-w-0 flex-col gap-3">
      <PanelHeader
        title="Market overview"
        description="Indexed Robinhood Chain pools. Missing figures stay missing."
        level={2}
      />
      <div className="grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-3">
        <OverviewPanel
          title="Trending"
          description="Discovery trending board"
          href="/discovery?board=trending"
          loading={trending.isLoading}
          unavailable={!trending.data && !trending.isLoading}
          stale={Boolean(trending.isError && trending.data)}
          rankingUnavailable={trending.data?.ranking === "unavailable"}
          rows={trendingView.rows}
          metric="trades"
          emptyTitle="No trending pools"
          onRetry={() => void trending.refetch()}
        />
        <OverviewPanel
          title="Gainers"
          description="Discovery gainers board"
          href="/discovery?board=gainers"
          loading={gainers.isLoading}
          unavailable={!gainers.data && !gainers.isLoading}
          stale={Boolean(gainers.isError && gainers.data)}
          rankingUnavailable={gainers.data?.ranking === "unavailable"}
          withholdUnranked={gainersView.withheld}
          rows={gainersView.rows}
          metric="change"
          emptyTitle="No gainers"
          onRetry={() => void gainers.refetch()}
        />
        <OverviewPanel
          title="Losers"
          description="Discovery losers board"
          href="/discovery?board=losers"
          loading={losers.isLoading}
          unavailable={!losers.data && !losers.isLoading}
          stale={Boolean(losers.isError && losers.data)}
          rankingUnavailable={losers.data?.ranking === "unavailable"}
          withholdUnranked={losersView.withheld}
          rows={losersView.rows}
          metric="change"
          emptyTitle="No losers"
          onRetry={() => void losers.refetch()}
        />
        <OverviewPanel
          title="Volume"
          description="Discovery volume board"
          href="/discovery?board=volume"
          loading={volume.isLoading}
          unavailable={!volume.data && !volume.isLoading}
          stale={Boolean(volume.isError && volume.data)}
          rankingUnavailable={volume.data?.ranking === "unavailable"}
          rows={volumeView.rows}
          metric="volume"
          emptyTitle="No volume-ranked pools"
          onRetry={() => void volume.refetch()}
        />
        <OverviewPanel
          title="Liquidity"
          description="Reported USD liquidity on this catalog page"
          href="/discovery"
          loading={catalog.isLoading}
          unavailable={!catalog.data && !catalog.isLoading}
          stale={Boolean(catalog.isError && catalog.data)}
          rows={liquidityRows}
          metric="liquidity"
          emptyTitle="No reported USD liquidity"
          onRetry={() => void catalog.refetch()}
        />
        <OverviewPanel
          title="Transaction activity"
          description="Complete 24h trade counts on this catalog page"
          href="/discovery"
          loading={catalog.isLoading}
          unavailable={!catalog.data && !catalog.isLoading}
          stale={Boolean(catalog.isError && catalog.data)}
          rows={activityRows}
          metric="trades"
          emptyTitle="No complete 24h trade counts"
          onRetry={() => void catalog.refetch()}
        />
      </div>
      <p role="note" className="pf-t-xs m-0 text-pf-fg-3">
        {OVERVIEW_PAGE_NOTE}
      </p>
    </section>
  );
}
