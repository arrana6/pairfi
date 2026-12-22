"use client";

import { use } from "react";
import Link from "next/link";
import { useAccount, useReadContract } from "wagmi";
import type { Address } from "viem";
import { Lock } from "lucide-react";
import { HoldersTable } from "@/components/holders-table";
import { QueryStatus } from "@/components/public-query-state";
import { useMarket, useTrades, useConfig } from "@/hooks/use-api";
import { useTransaction } from "@/hooks/use-transaction";
import { BondingCurveAbi } from "@/lib/abis";
import { StatusBadge } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { IDENTITY_LABELS, formatV4FeeTier, formatV4TickSpacing, hasGraduationDust, isV2Graduated, isV4Graduated, tradingVenue } from "@/lib/product/graduation";
import { PairHero } from "@/components/pair-hero";
import { PairGraduationCard, PairMarketOverview } from "@/components/pair-top-stats";
import { YourPosition } from "@/components/your-position";
import { ClientTime } from "@/components/client-time";
import { PriceChart } from "@/components/price-chart";
import { RelativePerformanceBlock } from "@/components/relative-performance";
import { TradingPanel } from "@/components/trading-panel";
import { TransactionStatus } from "@/components/transaction-status";
import { TokenProjectCard } from "@/components/token-profile";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { formatCount, formatPercent, formatTokenAmount, formatUsd, timeAgo, toBigInt, trendClass } from "@/lib/format";
import { relativeFromMarket } from "@/lib/product/relative";
import { activeChain } from "@/lib/chain/config";
import { cn } from "@/lib/utils";
import { MarketCommandCenter } from "@/components/terminal/market-command";
import { pairSurfaceMayWrite } from "@/lib/product/pair-execution";
import { tradeLiquidityEvidence, tradingEligibility } from "@/lib/product/trade-eligibility";

export default function PairPage({ params }: { params: Promise<{ pairId: string }> }) {
  const { pairId } = use(params);
  const query = useMarket(pairId);
  const { data, view } = query;

  if (view.state === "LOADING") return <div aria-busy="true"><h1 className="sr-only">Market</h1><QueryStatus view={view} label="Market data" /><PairSkeleton /></div>;
  if (!data) {
    return (
      <div className="rounded-md border border-dashed p-10 text-center">
        <h1 className="sr-only">Market</h1>
        <QueryStatus view={view} label="Market data" retry={query.retry} />
        <Button asChild variant="outline" className="mt-4">
          <Link href="/markets">Back to markets</Link>
        </Button>
      </div>
    );
  }
  const m = data.market;

  return (
    <div className="space-y-4">
      <QueryStatus view={view} label="Market data" retry={query.retry} />
      <PairHero market={m} />
      <a href="#ask-pairfi" className="inline-flex min-h-10 items-center rounded-lg border px-3 py-2 text-sm text-primary">Ask DEXOMO about this market</a>
      <PairMarketOverview market={m} />

      {m.status === "GRADUATED" && m.dataSource !== "live" && (
        <div className="flex items-center gap-2 rounded-md border border-emerald-500/20 bg-emerald-500/5 px-4 py-2 text-xs text-emerald-200">
          <Lock className="size-3.5" /> Graduated {m.graduatedAt ? timeAgo(m.graduatedAt) : ""}.{" "}
          {isV4Graduated(m)
            ? "Liquidity is permanently locked in GraduationLocker — enforced on-chain, not just displayed."
            : "Liquidity is permanently locked in the LiquidityManager contract — enforced on-chain, not just displayed."}
        </div>
      )}
      {m.status === "PAUSED" && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-200">
          This market is paused by protocol risk controls.{" "}
          {isV4Graduated(m)
            ? "The Uniswap V4 pool remains on-chain. Public DEXOMO V4 trading is not enabled. DEXOMO does not send paused markets back to the bonding curve."
            : m.ammPool
              ? "The Uniswap V2 pool exists outside protocol control and may still be tradable elsewhere; DEXOMO does not route trades to paused markets."
              : "Bonding-curve trading is halted on-chain. Pause does not trap a graduation that is already in progress."}
        </div>
      )}

      <div
        data-pair-trading-grid
        className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,330px)]"
      >
        <div data-pair-chart className="min-w-0">
          <PriceChart
            pairId={m.pairId}
            quoteSymbol={m.quote.symbol}
            pairLabel={`${m.base.symbol}/${m.quote.symbol}`}
            currentPriceUsd={m.priceUsd}
            currentPriceQuote={m.priceQuote}
          />
        </div>
        <div data-pair-trade-col className="min-w-0 w-full space-y-3 lg:sticky lg:top-20 lg:self-start">
          <p role="status" className="rounded-md border px-3 py-2 text-xs text-muted-foreground">{tradingEligibility(tradeLiquidityEvidence({ liquidityUsd: m.liquidityUsd, dataSource: m.dataSource })).reason} Pair-page writes stay off in this shell.</p>
          <fieldset disabled className="m-0 min-w-0 border-0 p-0">
            <TradingPanel market={m} className="w-full min-w-0" writeSurface="pair-page" />
          </fieldset>
          <YourPosition market={m} className="w-full min-w-0" />
          <CreatorFees m={m} />
        </div>
      </div>

      <PairGraduationCard market={m} />

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Recent trades</h2>
        <TradesTable pairId={m.pairId} quoteSymbol={m.quote.symbol} baseSymbol={m.base.symbol} quoteDecimals={m.quote.decimals} />
      </section>

      <Tabs defaultValue="overview">
        <TabsList className="h-auto w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto sm:w-fit" aria-label="Market details">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="token">Token</TabsTrigger>
          <TabsTrigger value="creator">Creator</TabsTrigger>
          <TabsTrigger value="market">Market</TabsTrigger>
          <TabsTrigger value="contracts">Contracts</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="space-y-4 pt-3">
          <OverviewPanel m={m} />
        </TabsContent>
        <TabsContent value="token" className="space-y-4 pt-3">
          <AboutPanel m={m} />
          <details className="rounded-md border p-4"><summary className="cursor-pointer text-sm">Token holders</summary><HoldersTable pairId={m.pairId} symbol={m.base.symbol} /></details>
        </TabsContent>
        <TabsContent value="creator" className="space-y-4 pt-3">
          <CreatorPanel m={m} />
        </TabsContent>
        <TabsContent value="market" className="space-y-4 pt-3">
          <LiquidityPanel m={m} />
          <details className="rounded-md border p-4"><summary className="cursor-pointer text-sm">Advanced / Technical Details</summary><QuoteAssetHealth m={m} /><AnalyticsPanel data={data} /></details>
        </TabsContent>
        <TabsContent value="contracts" className="space-y-4 pt-3">
          <ContractsPanel m={m} />
        </TabsContent>
      </Tabs>

      <MarketCommandCenter
        baseToken={m.base.address}
        quoteAsset={m.quote.address}
        pairId={m.pairId}
        social={m.base}
        wallets={<HoldersTable pairId={m.pairId} symbol={m.base.symbol} />}
        attachment={{
          chainId: data.meta?.chainId ?? 0,
          venueId: "pairfi-native",
          poolId: m.pairId,
          pairLabel: `${m.base.symbol}/${m.quote.symbol}`,
          marketHref: `/pairs/${m.pairId}`,
          researchHref: `/tokens/${m.base.address}`,
          walletsHref: "#wallets",
        }}
      />
    </div>
  );
}

function OverviewPanel({ m }: { m: NonNullable<ReturnType<typeof useMarket>["data"]>["market"] }) {
  const venue = tradingVenue(m);
  const lifecycle =
    m.status === "ACTIVE_CURVE"
      ? "This pair is trading on the DEXOMO bonding curve."
      : m.status === "GRADUATING"
        ? "Graduation target reached. Curve buying is halted until graduation is finalized."
        : m.status === "GRADUATED" && isV4Graduated(m)
          ? "Graduated to Uniswap V4. Graduation principal is permanently locked."
          : m.status === "GRADUATED"
            ? "Graduated off the bonding curve."
            : `Market status: ${m.status.toLowerCase()}.`;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="rounded-md border bg-card p-4 text-sm">
        <h3 className="font-semibold">Lifecycle</h3>
        <p className="mt-2 text-xs text-muted-foreground">{lifecycle}</p>
        <dl className="mt-3 space-y-1.5 text-xs">
          <Row k="Venue" v={venue === "curve" ? "Bonding curve" : venue === "v4" ? "Uniswap V4" : venue === "v2" ? "Uniswap V2" : "—"} />
          <Row k="Created" v={<ClientTime date={m.createdAt} />} />
          <Row k="Last trade" v={m.lastTradeAt ? timeAgo(m.lastTradeAt) : "No trades yet"} />
          <Row k="Primary market" v={m.isPrimary ? "Yes" : "No"} />
        </dl>
      </div>
      <div className="rounded-md border bg-card p-4 text-sm">
        <h3 className="font-semibold">Contracts</h3>
        <dl className="mt-3 space-y-1.5 text-xs">
          <Row k={IDENTITY_LABELS.token} v={<ExplorerLink value={m.base.address} kind="token" />} />
          {m.bondingCurve && !/^0x0{40}$/i.test(m.bondingCurve) && <Row k={IDENTITY_LABELS.curve} v={<ExplorerLink value={m.bondingCurve} />} />}
          <Row k="Creator" v={<ExplorerLink value={m.creator} />} />
        </dl>
        <p className="mt-3 text-[11px] text-muted-foreground">Verify the token contract before trading. Market stats live in the overview above.</p>
      </div>
    </div>
  );
}

function QuoteAssetHealth({ m }: { m: NonNullable<ReturnType<typeof useMarket>["data"]>["market"] }) {
  return (
    <div className="rounded-md border bg-card p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Quote asset: {m.quote.symbol}</h3>
        <Link href={`/assets/${m.quote.address}`} className="text-xs text-primary hover:underline">
          All {m.quote.symbol} markets
        </Link>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 text-xs md:grid-cols-4">
        <KV k="Contract" v={<ExplorerLink value={m.quote.address} kind="token" />} />
        <KV k="Verification" v={<StatusBadge status={m.quote.verificationLevel} />} />
        <KV k="Oracle" v={<StatusBadge status={m.quote.oracleStatus} />} />
        <KV k="Registry status" v={<StatusBadge status={m.quote.status} />} />
      </div>
      <p className="mt-3 text-[11px] text-muted-foreground">
        Reference USD prices {m.dataSource === "live" ? "come from Robinhood DEX / CoinGecko market data" : "come from the Chainlink-style oracle configured in the Asset Registry"} and are used for valuation and analytics only — never as an execution price.
        {m.quote.type === "STOCK_TOKEN" && " Stock Tokens are issued by a third party and provide economic exposure to the underlying security; corporate actions are handled by the issuer's on-chain multiplier, not by DEXOMO."}
      </p>
    </div>
  );
}

function KV({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div>
      <p className="text-muted-foreground">{k}</p>
      <div className="mt-0.5">{v}</div>
    </div>
  );
}

function TradesTable({ pairId, quoteSymbol, baseSymbol, quoteDecimals }: { pairId: string; quoteSymbol: string; baseSymbol: string; quoteDecimals: number }) {
  const query = useTrades(pairId, 25);
  const { data, isLoading, isError, isFetching, dataUpdatedAt } = query;
  if (isLoading && !data) return <Skeleton className="h-48" />;
  if (!data) {
    return (
      <Empty>
        Recent trades are temporarily unavailable.
        <button type="button" className="mt-3 min-h-10 rounded border px-3 text-primary" onClick={() => void query.refetch()}>Retry</button>
      </Empty>
    );
  }
  if (!data.trades.length) return <Empty>No trades yet</Empty>;
  return (
    <>
      {isError ? (
        <p role="status" className="rounded-md border px-3 py-2 text-xs text-muted-foreground">
          Showing the last received trades. Refresh failed. Received {dataUpdatedAt ? new Date(dataUpdatedAt).toISOString() : "at an unknown time"}; receipt time does not establish freshness.
        </p>
      ) : isFetching ? (
        <p role="status" className="text-xs text-muted-foreground">Refreshing trades…</p>
      ) : null}
    <div className="space-y-2 md:hidden">
      {data.trades.map((t) => {
        const baseAmt = t.side === "BUY" ? t.amountOut : t.amountIn;
        const quoteAmt = t.side === "BUY" ? t.amountIn : t.amountOut;
        return (
          <div key={t.id} className="rounded-md border bg-card p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <StatusBadge status={t.side} />
              <span className="text-muted-foreground">{timeAgo(t.timestamp)}</span>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-2">
              <div><dt className="text-muted-foreground">{baseSymbol}</dt><dd className="tabular">{formatTokenAmount(baseAmt, 18, 2)}</dd></div>
              <div><dt className="text-muted-foreground">{quoteSymbol}</dt><dd className="tabular">{formatTokenAmount(quoteAmt, quoteDecimals, 4)}</dd></div>
              <div><dt className="text-muted-foreground">Value</dt><dd className="tabular">{formatUsd(t.valueUsd)}</dd></div>
              <div><dt className="text-muted-foreground">Price</dt><dd className="tabular">{formatUsd(t.priceUsd, false)}</dd></div>
            </dl>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <ExplorerLink value={t.wallet} />
              <ExplorerLink value={t.txHash} kind="tx" />
            </div>
          </div>
        );
      })}
    </div>
    <div className="hidden overflow-x-auto rounded-md border md:block">
      <table className="w-full text-xs">
        <thead className="bg-white/[0.03] text-[10px] uppercase tracking-wider text-muted-foreground">
          <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left">
            <th>Time</th>
            <th>Side</th>
            <th>Venue</th>
            <th className="!text-right">{baseSymbol}</th>
            <th className="!text-right">{quoteSymbol}</th>
            <th className="!text-right">Value</th>
            <th className="!text-right">Price</th>
            <th>Wallet</th>
            <th>Tx</th>
          </tr>
        </thead>
        <tbody>
          {data.trades.map((t) => {
            const baseAmt = t.side === "BUY" ? t.amountOut : t.amountIn;
            const quoteAmt = t.side === "BUY" ? t.amountIn : t.amountOut;
            return (
              <tr key={t.id} className="border-t">
                <td className="px-3 py-1.5 text-muted-foreground">{timeAgo(t.timestamp)}</td>
                <td className="px-3">
                  <StatusBadge status={t.side} />
                </td>
                <td className="px-3">
                  <StatusBadge status={t.venue} />
                </td>
                <td className="tabular px-3 text-right">{formatTokenAmount(baseAmt, 18, 2)}</td>
                <td className="tabular px-3 text-right">{formatTokenAmount(quoteAmt, quoteDecimals, 4)}</td>
                <td className="tabular px-3 text-right">{formatUsd(t.valueUsd)}</td>
                <td className="tabular px-3 text-right">{formatUsd(t.priceUsd, false)}</td>
                <td className="px-3">
                  <ExplorerLink value={t.wallet} />
                </td>
                <td className="px-3">
                  <ExplorerLink value={t.txHash} kind="tx" />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    </>
  );
}


function LiquidityPanel({ m }: { m: NonNullable<ReturnType<typeof useMarket>["data"]>["market"] }) {
  const { data: config } = useConfig();
  const v4 = isV4Graduated(m) ? m.v4 : null;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="rounded-md border bg-card p-4 text-sm">
        <h3 className="font-semibold">Current liquidity</h3>
        <p className="tabular mt-1 text-2xl font-semibold">{formatUsd(m.liquidityUsd)}</p>
        {isV4Graduated(m) ? (
          <dl className="mt-3 space-y-1.5 text-xs">
            <Row k="Destination" v="Graduated to Uniswap V4" />
            <Row k={IDENTITY_LABELS.v4PoolId} v={v4?.poolId ? <ExplorerLink value={v4.poolId} kind="bytes32" /> : "—"} />
            <Row k={IDENTITY_LABELS.locker} v={v4?.locker ? <ExplorerLink value={v4.locker} /> : "—"} />
            <Row k={IDENTITY_LABELS.hook} v={v4?.hook ? <ExplorerLink value={v4.hook} /> : "—"} />
            <Row k="Fee tier" v={formatV4FeeTier(v4?.fee)} />
            <Row k="Tick spacing" v={formatV4TickSpacing(v4?.tickSpacing)} />
            <Row k="Locked liquidity" v={<span className="text-emerald-300">LOCKED · Permanent</span>} />
            {v4?.positionId && v4.positionId !== "0" && <Row k="Position ID" v={<span className="mono">{v4.positionId}</span>} />}
            {hasGraduationDust(m.graduationDustBase) && (
              <Row k="Graduation dust (base)" v={formatTokenAmount(m.graduationDustBase!, 18, 4)} />
            )}
            {hasGraduationDust(m.graduationDustQuote) && (
              <Row k={`Graduation dust (${m.quote.symbol})`} v={formatTokenAmount(m.graduationDustQuote!, m.quote.decimals, 4)} />
            )}
          </dl>
        ) : isV2Graduated(m) || m.status === "GRADUATED" ? (
          <dl className="mt-3 space-y-1.5 text-xs">
            <Row k="Pool type" v={m.dex ?? (m.dataSource === "live" ? "AMM" : "Uniswap V2")} />
            <Row k={IDENTITY_LABELS.v2Pool} v={m.ammPool ? <ExplorerLink value={m.ammPool} /> : "—"} />
            {m.dataSource === "live" ? (
              <Row k="Liquidity lock" v="Not a DEXOMO-graduated pool — lock status is not claimed" />
            ) : (
              <>
                <Row k="Liquidity lock" v={<span className="text-emerald-300">LOCKED · Permanent</span>} />
                <Row k="Lock holder" v={config?.addresses.liquidityManager ? <ExplorerLink value={config.addresses.liquidityManager} /> : "LiquidityManager"} />
              </>
            )}
          </dl>
        ) : (
          <dl className="mt-3 space-y-1.5 text-xs">
            <Row k="Venue" v="Bonding curve (constant product, virtual reserves)" />
            <Row k="Quote reserve" v={`${formatTokenAmount(m.curve.realQuoteReserve, m.quote.decimals, 4)} ${m.quote.symbol}`} />
            <Row k="Tokens sold" v={`${formatTokenAmount(m.curve.tokensSold, 18, 0)} / ${formatTokenAmount(m.curve.curveSupply, 18, 0)}`} />
            <Row k="Reserved for graduation" v={`${formatTokenAmount((toBigInt(m.curve.totalSupply) - toBigInt(m.curve.curveSupply)).toString(), 18, 0)} ${m.base.symbol}`} />
          </dl>
        )}
      </div>
      <div className="rounded-md border bg-card p-4 text-sm">
        <h3 className="font-semibold">{isV4Graduated(m) ? "Locked principal" : m.status === "ACTIVE_CURVE" || m.status === "GRADUATING" ? "Liquidity begins at graduation" : "Add / remove liquidity"}</h3>
        {isV4Graduated(m) ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Graduation principal is permanently locked in GraduationLocker. There is no withdraw or rescue path in this UI. Public V4 trading is not enabled in this shell.
          </p>
        ) : isV2Graduated(m) || m.status === "GRADUATED" ? (
          <>
            <p className="mt-2 text-xs text-muted-foreground">
              {m.dataSource === "live"
                ? "This pool lives on Robinhood Chain. DEXOMO does not custody or lock this liquidity."
                : "The graduation liquidity is locked permanently and can never be removed by anyone — including the protocol. Additional LPs can add or remove their own liquidity directly on Uniswap."}
            </p>
            {isV2Graduated(m) && m.ammPool && (
              <Button asChild variant="outline" size="sm" className="mt-3">
                <a href={`https://app.uniswap.org/explore/pools/${m.ammPool}`} target="_blank" rel="noreferrer">
                  Open V2 pool on Uniswap
                </a>
              </Button>
            )}
          </>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">
            Liquidity provision opens after graduation. While on the curve, every buy adds {m.quote.symbol} to the reserve and every sell removes it; the reserve is fully redeemable by holders.
          </p>
        )}
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-3">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="min-w-0 tabular text-right [overflow-wrap:anywhere]">{v}</dd>
    </div>
  );
}

function AnalyticsPanel({ data }: { data: NonNullable<ReturnType<typeof useMarket>["data"]> }) {
  const m = data.market;
  return (
    <div className="space-y-3">
      <RelativePerformanceBlock tokenSymbol={m.base.symbol} quoteSymbol={m.quote.symbol} legs={relativeFromMarket(m)} />
      <div className="grid gap-3 md:grid-cols-2">
      <div className="rounded-md border bg-card p-4">
        <div className="flex items-baseline justify-between">
          <h3 className="text-sm font-semibold">Market health</h3>
          <p className="tabular text-2xl font-semibold">{data.health.score}/100</p>
        </div>
        <ul className="mt-3 space-y-2 text-xs">
          {data.health.components.map((c) => (
            <li key={c.key}>
              <div className="flex justify-between">
                <span>
                  {c.label} <span className="text-muted-foreground">× {c.weight}</span>
                </span>
                <span className="tabular">{c.score}</span>
              </div>
              <Progress value={c.score} className="mt-1 h-1" />
              <p className="mt-0.5 text-[10px] text-muted-foreground">{c.detail}</p>
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-3">
        <div className="rounded-md border bg-card p-4 text-sm">
          <h3 className="font-semibold">Correlation with {m.quote.symbol}</h3>
          {data.correlation ? (
            <>
              <p className="tabular mt-1 text-2xl font-semibold">{data.correlation.value.toFixed(2)}</p>
              <p className="text-xs text-muted-foreground">
                Relationship: {data.correlation.label} · Pearson correlation of hourly USD returns over {data.correlation.samples} samples.
              </p>
            </>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">Not enough historical data (requires at least 24 hourly observations).</p>
          )}
        </div>
        <div className="rounded-md border bg-card p-4 text-sm">
          <h3 className="font-semibold">Since launch</h3>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
            <div>
              <p className="text-muted-foreground">{m.base.symbol}</p>
              <p className={cn("tabular font-semibold", trendClass(data.sinceLaunch.tokenReturn))}>{formatPercent(data.sinceLaunch.tokenReturn)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">{m.quote.symbol}</p>
              <p className={cn("tabular font-semibold", trendClass(data.sinceLaunch.quoteReturn))}>{formatPercent(data.sinceLaunch.quoteReturn)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Relative</p>
              <p className={cn("tabular font-semibold", trendClass(data.sinceLaunch.relativeReturn))}>{formatPercent(data.sinceLaunch.relativeReturn)}</p>
            </div>
          </div>
        </div>
        <div className="rounded-md border bg-card p-4 text-xs">
          <h3 className="text-sm font-semibold">Activity</h3>
          <dl className="mt-2 space-y-1">
            <Row k="Unique traders" v={formatCount(m.uniqueTraders)} />
            <Row k="Buy / sell ratio" v={m.sellCount ? (m.buyCount / m.sellCount).toFixed(2) : m.buyCount ? "∞" : "—"} />
            <Row k="Total volume" v={formatUsd(m.volumeTotalUsd)} />
            <Row k="Last trade" v={m.lastTradeAt ? timeAgo(m.lastTradeAt) : "—"} />
            <Row k="Created" v={timeAgo(m.createdAt)} />
          </dl>
        </div>
      </div>
      </div>
    </div>
  );
}

function AboutPanel({ m }: { m: NonNullable<ReturnType<typeof useMarket>["data"]>["market"] }) {
  const venue = tradingVenue(m);
  const lifecycle =
    m.status === "ACTIVE_CURVE"
      ? "Bonding curve"
      : m.status === "GRADUATING"
        ? "Graduating"
        : m.status === "GRADUATED"
          ? "Graduated"
          : m.status === "PAUSED"
            ? "Paused"
            : m.status;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2">
      <TokenProjectCard token={m.base} />
      <div className="space-y-3">
        <div className="rounded-md border bg-card p-4 text-xs">
          <p className="kicker">Token</p>
          <dl className="mt-2 space-y-1.5">
            <Row k="Token Contract" v={<ExplorerLink value={m.base.address} kind="token" full />} />
            <Row k="Creator" v={<ExplorerLink value={m.creator} full />} />
            <Row k="Created" v={<ClientTime date={m.createdAt} />} />
            <Row k="Network" v={activeChain.name} />
          </dl>
        </div>
        <div className="rounded-md border bg-card p-4 text-xs">
          <p className="kicker">Market</p>
          <dl className="mt-2 space-y-1.5">
            <Row k="Pair" v={`${m.base.symbol}/${m.quote.symbol}`} />
            <Row k="Status" v={m.isPrimary ? "Primary" : "Secondary"} />
            <Row k="Lifecycle" v={lifecycle} />
            <Row k="Venue" v={venue === "curve" ? "Bonding curve" : venue === "v4" ? "Uniswap V4" : venue === "v2" ? "Uniswap V2" : "—"} />
            <Row k="Quote asset" v={<ExplorerLink value={m.quote.address} kind="token" />} />
            <Row k="Pair ID" v={<ExplorerLink value={m.pairId} kind="bytes32" full />} />
            {m.bondingCurve && !/^0x0{40}$/i.test(m.bondingCurve) && (
              <Row k="Bonding Curve Address" v={<ExplorerLink value={m.bondingCurve} full />} />
            )}
            {isV2Graduated(m) && m.ammPool && <Row k={IDENTITY_LABELS.v2Pool} v={<ExplorerLink value={m.ammPool} full />} />}
            {isV4Graduated(m) && (
              <>
                <Row k={IDENTITY_LABELS.v4PoolId} v={<ExplorerLink value={m.v4?.poolId ?? ""} kind="bytes32" full />} />
                <Row k={IDENTITY_LABELS.locker} v={<ExplorerLink value={m.v4?.locker ?? ""} full />} />
                <Row k={IDENTITY_LABELS.hook} v={<ExplorerLink value={m.v4?.hook ?? ""} full />} />
              </>
            )}
          </dl>
          <p className="mt-3 text-[11px] text-amber-300/90">Similar symbols may already exist. Verify the contract address before trading.</p>
        </div>
      </div>
    </div>
  );
}

function CreatorPanel({ m }: { m: NonNullable<ReturnType<typeof useMarket>["data"]>["market"] }) {
  return (
    <div className="space-y-3 rounded-md border bg-card p-4 text-sm">
      <h3 className="font-semibold">Creator</h3>
      <p className="text-xs text-muted-foreground">Creator identity is the wallet that launched this token. Google or email login does not determine ownership.</p>
      <dl className="space-y-1.5 text-xs">
        <Row k="Creator wallet" v={<ExplorerLink value={m.creator} />} />
        <Row k="Primary pair" v={m.isPrimary ? "Yes" : "Secondary pair"} />
        <Row k="Graduation" v={m.status === "GRADUATED" ? "Graduated" : m.status === "GRADUATING" ? "Graduating" : "Bonding Curve"} />
      </dl>
      <div className="flex flex-wrap gap-3 text-sm">
        <Link href="/creator#my-launches" className="text-primary">My Launches</Link>
        <Link href="/creator" className="text-primary">Creator Dashboard</Link>
      </div>
      <div className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">Secondary pairs</p>
        <p className="mt-1">One token contract stays forever. A later pair uses the same {m.base.symbol} contract and does not mint more supply. The primary pair must graduate before a secondary pair can activate. Secondary activation is not sent from this page.</p>
        <Link href={`/tokens/${m.base.address}`} className="mt-2 inline-block text-primary">View pairs for this token</Link>
      </div>
    </div>
  );
}

function ContractsPanel({ m }: { m: NonNullable<ReturnType<typeof useMarket>["data"]>["market"] }) {
  return (
    <div className="rounded-md border bg-card p-4 text-sm">
      <h3 className="font-semibold">Contracts</h3>
      <dl className="mt-3 space-y-1.5 text-xs">
        <Row k={IDENTITY_LABELS.token} v={<ExplorerLink value={m.base.address} kind="token" />} />
        {m.bondingCurve && !/^0x0{40}$/i.test(m.bondingCurve) && <Row k={IDENTITY_LABELS.curve} v={<ExplorerLink value={m.bondingCurve} />} />}
        <Row k="Creator" v={<ExplorerLink value={m.creator} />} />
        <Row k="Pair ID" v={<ExplorerLink value={m.pairId} kind="bytes32" />} />
        {isV4Graduated(m) && m.v4?.poolId && <Row k={IDENTITY_LABELS.v4PoolId} v={<ExplorerLink value={m.v4.poolId} kind="bytes32" />} />}
        {isV2Graduated(m) && m.ammPool && <Row k={IDENTITY_LABELS.v2Pool} v={<ExplorerLink value={m.ammPool} />} />}
      </dl>
    </div>
  );
}

function CreatorFees({ m }: { m: NonNullable<ReturnType<typeof useMarket>["data"]>["market"] }) {
  const { address } = useAccount();
  const tx = useTransaction();
  const isCreator = address && address.toLowerCase() === m.creator.toLowerCase();
  const { data: accrued, refetch } = useReadContract({
    chainId: activeChain.id,
    address: m.bondingCurve as Address,
    abi: BondingCurveAbi,
    functionName: "creatorFeesAccrued",
    query: { enabled: Boolean(isCreator), refetchInterval: 8_000 },
  });
  const { data: claimed } = useReadContract({
    chainId: activeChain.id,
    address: m.bondingCurve as Address,
    abi: BondingCurveAbi,
    functionName: "totalCreatorFeesClaimed",
    query: { enabled: Boolean(isCreator), refetchInterval: 15_000 },
  });
  if (!isCreator) return null;
  const claim = async () => {
    if (!pairSurfaceMayWrite("pair-page")) return;
    const hash = await tx.run([{ label: "Claim creator fees", address: m.bondingCurve as Address, abi: BondingCurveAbi, functionName: "claimCreatorFees", args: [] }] as never);
    if (hash) refetch();
  };
  return (
    <div className="rounded-md border bg-card p-4 text-sm">
      <h3 className="font-semibold">Creator revenue</h3>
      <dl className="mt-2 space-y-1 text-xs">
        <Row k="Claimable" v={`${accrued !== undefined ? formatTokenAmount(accrued, m.quote.decimals, 6) : "—"} ${m.quote.symbol}`} />
        <Row k="Claimed to date" v={`${claimed !== undefined ? formatTokenAmount(claimed, m.quote.decimals, 6) : "—"} ${m.quote.symbol}`} />
      </dl>
      <Button size="sm" className="mt-3 w-full" variant="outline" disabled={!pairSurfaceMayWrite("pair-page") || !accrued || accrued === 0n || tx.busy} onClick={claim}>
        Claim fees
      </Button>
      {!pairSurfaceMayWrite("pair-page") ? <p className="mt-2 text-xs text-muted-foreground">Claim stays off on this pair page. This shell does not submit the transaction.</p> : null}
      <TransactionStatus state={tx.state} onDismiss={tx.reset} className="mt-2" />
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">{children}</div>;
}

function PairSkeleton() {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <Skeleton className="size-12" />
        <div className="space-y-2">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-72" />
        </div>
      </div>
      <Skeleton className="h-24" />
      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,330px)]">
        <Skeleton className="h-[360px] lg:h-[520px]" />
        <Skeleton className="h-[360px] lg:h-[520px]" />
      </div>
    </div>
  );
}
