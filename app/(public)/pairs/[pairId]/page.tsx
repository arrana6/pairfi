"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useAccount, useReadContract } from "wagmi";
import type { Address } from "viem";
import { Globe, MessageCircle, Send, Lock } from "lucide-react";
import { useMarket, useTrades, useHolders, useConfig } from "@/hooks/use-api";
import { useTransaction } from "@/hooks/use-transaction";
import { BondingCurveAbi } from "@/lib/abis";
import { StatusBadge, Pill } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { IDENTITY_LABELS, afterGraduationFeeCopy, formatV4FeeTier, formatV4TickSpacing, hasGraduationDust, isV2Graduated, isV4Graduated, tradingVenue } from "@/lib/product/graduation";
import { PairHero, PairPriceHero } from "@/components/pair-hero";
import { PairGraduationCard, PairMarketStrip } from "@/components/pair-top-stats";
import { YourPosition } from "@/components/your-position";
import { ClientTime } from "@/components/client-time";
import { PriceChart } from "@/components/price-chart";
import { RelativePerformanceBlock } from "@/components/relative-performance";
import { TradingPanel } from "@/components/trading-panel";
import { TransactionStatus } from "@/components/transaction-status";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from "@/components/ui/sheet";
import { formatBps, formatCount, formatPercent, formatTokenAmount, formatUsd, shortAddress, timeAgo, toBigInt, trendClass } from "@/lib/format";
import { relativeFromMarket } from "@/lib/product/relative";
import { cn } from "@/lib/utils";

export default function PairPage({ params }: { params: Promise<{ pairId: string }> }) {
  const { pairId } = use(params);
  const { data, isLoading, isError } = useMarket(pairId);
  const [tradeOpen, setTradeOpen] = useState(false);

  if (isLoading) return <PairSkeleton />;
  if (isError || !data) {
    return (
      <div className="rounded-md border border-dashed p-10 text-center">
        <p className="font-medium">Market not found</p>
        <p className="mt-1 text-sm text-muted-foreground">This pair is not indexed yet or the id is invalid. Verify the contract address before trading anything.</p>
        <Button asChild variant="outline" className="mt-4">
          <Link href="/markets">Back to markets</Link>
        </Button>
      </div>
    );
  }
  const m = data.market;

  return (
    <div className="space-y-4 pb-20 lg:pb-0">
      <PairHero market={m} />
      <PairPriceHero market={m} />
      <PairMarketStrip market={m} />
      {(m.status === "ACTIVE_CURVE" || m.status === "GRADUATING") && <PairGraduationCard market={m} />}
      <RelativePerformanceBlock tokenSymbol={m.base.symbol} quoteSymbol={m.quote.symbol} legs={relativeFromMarket(m)} />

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
            ? "The Uniswap V4 pool remains on-chain. Public PairFi V4 trading is not enabled. PairFi does not send paused markets back to the bonding curve."
            : m.ammPool
              ? "The Uniswap V2 pool exists outside protocol control and may still be tradable elsewhere; PairFi does not route trades to paused markets."
              : "Bonding-curve trading is halted on-chain. Pause does not trap a graduation that is already in progress."}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          <PriceChart pairId={m.pairId} quoteSymbol={m.quote.symbol} />

          <Tabs defaultValue="overview">
            <TabsList className="w-full justify-start overflow-x-auto">
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="trades">Trades</TabsTrigger>
              <TabsTrigger value="holders">Holders</TabsTrigger>
              <TabsTrigger value="liquidity">Liquidity</TabsTrigger>
              <TabsTrigger value="analytics">Analytics</TabsTrigger>
              <TabsTrigger value="about">About</TabsTrigger>
            </TabsList>
            <TabsContent value="overview" className="space-y-4 pt-3">
              <OverviewPanel m={m} />
              <QuoteAssetHealth m={m} />
            </TabsContent>
            <TabsContent value="trades" className="pt-3">
              <TradesTable pairId={m.pairId} quoteSymbol={m.quote.symbol} baseSymbol={m.base.symbol} quoteDecimals={m.quote.decimals} />
            </TabsContent>
            <TabsContent value="holders" className="pt-3">
              <HoldersTable pairId={m.pairId} symbol={m.base.symbol} />
            </TabsContent>
            <TabsContent value="liquidity" className="pt-3">
              <LiquidityPanel m={m} />
            </TabsContent>
            <TabsContent value="analytics" className="space-y-4 pt-3">
              <AnalyticsPanel data={data} />
            </TabsContent>
            <TabsContent value="about" className="pt-3">
              <AboutPanel m={m} />
            </TabsContent>
          </Tabs>
        </div>
        <div className="hidden min-w-0 lg:block">
          <div className="sticky top-20 space-y-3">
            <YourPosition market={m} />
            <TradingPanel market={m} />
            <CreatorFees m={m} />
          </div>
        </div>
      </div>

      <div className="fixed inset-x-0 bottom-14 z-30 border-t bg-background/95 p-3 backdrop-blur lg:hidden">
        <Sheet open={tradeOpen} onOpenChange={setTradeOpen}>
          <SheetTrigger asChild>
            <Button className="h-11 w-full text-base font-semibold">
              {tradingVenue(m) === "v4" ? `V4 status · ${m.base.symbol}` : `Trade ${m.base.symbol}`}
            </Button>
          </SheetTrigger>
          <SheetContent side="bottom" className="max-h-[92vh] overflow-y-auto rounded-t-lg p-4">
            <SheetTitle className="mb-3">
              {m.base.symbol} / {m.quote.symbol}
            </SheetTitle>
            <div className="space-y-3">
              <YourPosition market={m} />
              <TradingPanel market={m} />
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </div>
  );
}

function OverviewPanel({ m }: { m: NonNullable<ReturnType<typeof useMarket>["data"]>["market"] }) {
  const venue = tradingVenue(m);
  const lifecycle =
    m.status === "ACTIVE_CURVE"
      ? "This pair is trading on the PairFi bonding curve."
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
          <Row k="Graduation" v={m.status === "ACTIVE_CURVE" || m.status === "GRADUATING" ? "On curve" : m.status === "GRADUATED" ? "Complete" : m.status} />
        </dl>
      </div>
      <div className="rounded-md border bg-card p-4 text-sm">
        <h3 className="font-semibold">Contracts</h3>
        <dl className="mt-3 space-y-1.5 text-xs">
          <Row k={IDENTITY_LABELS.token} v={<ExplorerLink value={m.base.address} kind="token" />} />
          {m.bondingCurve && !/^0x0{40}$/i.test(m.bondingCurve) && <Row k={IDENTITY_LABELS.curve} v={<ExplorerLink value={m.bondingCurve} />} />}
          <Row k="Creator" v={<ExplorerLink value={m.creator} />} />
        </dl>
        <p className="mt-3 text-[11px] text-muted-foreground">Verify the token contract before trading. Market stats live in the strip above.</p>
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
        {m.quote.type === "STOCK_TOKEN" && " Stock Tokens are issued by a third party and provide economic exposure to the underlying security; corporate actions are handled by the issuer's on-chain multiplier, not by PairFi."}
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
  const { data, isLoading } = useTrades(pairId, 100);
  if (isLoading) return <Skeleton className="h-48" />;
  if (!data?.trades.length) return <Empty>No trades yet. The first buy on the bonding curve sets the opening price.</Empty>;
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full min-w-[720px] text-xs">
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
  );
}

function HoldersTable({ pairId, symbol }: { pairId: string; symbol: string }) {
  const { data, isLoading } = useHolders(pairId);
  if (isLoading) return <Skeleton className="h-48" />;
  if (!data?.holders.length) return <Empty>No holders indexed yet.</Empty>;
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-xs">
        <thead className="bg-white/[0.03] text-[10px] uppercase tracking-wider text-muted-foreground">
          <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left">
            <th>#</th>
            <th>Wallet</th>
            <th className="!text-right">{symbol}</th>
            <th className="!text-right">Share</th>
          </tr>
        </thead>
        <tbody>
          {data.holders.map((h, i) => (
            <tr key={h.wallet} className="border-t">
              <td className="px-3 py-1.5 text-muted-foreground">{i + 1}</td>
              <td className="px-3">
                <span className="flex items-center gap-2">
                  <ExplorerLink value={h.wallet} />
                  {h.label && <Pill tone="violet">{h.label}</Pill>}
                </span>
              </td>
              <td className="tabular px-3 text-right">{formatTokenAmount(h.balance, 18, 2)}</td>
              <td className="tabular px-3 text-right">{Number(h.share).toFixed(2)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
            <Row k="Pool type" v={m.dex ?? (m.dataSource === "live" ? "AMM" : "Uniswap V2 · 0.30% LP fee")} />
            <Row k={IDENTITY_LABELS.v2Pool} v={m.ammPool ? <ExplorerLink value={m.ammPool} /> : "—"} />
            {m.dataSource === "live" ? (
              <Row k="Liquidity lock" v="Not a PairFi-graduated pool — lock status is not claimed" />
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
            Graduation principal is permanently locked in GraduationLocker. There is no withdraw or rescue path in this UI. V4 trading infrastructure is ready and fork-validated. Public V4 trading will activate after PairFi&apos;s Robinhood 4663 deployment.
          </p>
        ) : isV2Graduated(m) || m.status === "GRADUATED" ? (
          <>
            <p className="mt-2 text-xs text-muted-foreground">
              {m.dataSource === "live"
                ? "This pool lives on Robinhood Chain. PairFi does not custody or lock this liquidity."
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
    <div className="flex items-center justify-between gap-3">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="tabular text-right">{v}</dd>
    </div>
  );
}

function AnalyticsPanel({ data }: { data: NonNullable<ReturnType<typeof useMarket>["data"]> }) {
  const m = data.market;
  return (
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
  );
}

function AboutPanel({ m }: { m: NonNullable<ReturnType<typeof useMarket>["data"]>["market"] }) {
  const { data: config } = useConfig();
  const feeCopy = afterGraduationFeeCopy(m);
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="rounded-md border bg-card p-4 text-sm">
        <h3 className="font-semibold">{m.base.name}</h3>
        <p className="mt-2 whitespace-pre-line text-muted-foreground">{m.base.description ?? "The creator did not provide a description."}</p>
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          {m.base.website && <SocialLink href={m.base.website} icon={<Globe className="size-3" />} label="Website" />}
          {m.base.x && <SocialLink href={m.base.x} icon={<span className="font-bold">X</span>} label="X" />}
          {m.base.telegram && <SocialLink href={m.base.telegram} icon={<Send className="size-3" />} label="Telegram" />}
          {m.base.discord && <SocialLink href={m.base.discord} icon={<MessageCircle className="size-3" />} label="Discord" />}
        </div>
        <p className="mt-4 text-[11px] text-amber-300/90">Similar symbols may already exist. Verify the contract address before trading.</p>
      </div>
      <div className="rounded-md border bg-card p-4 text-xs">
        <h3 className="text-sm font-semibold">Contracts</h3>
        <dl className="mt-2 space-y-1.5">
          <Row k={IDENTITY_LABELS.token} v={<ExplorerLink value={m.base.address} kind="token" full />} />
          {m.bondingCurve && !/^0x0{40}$/i.test(m.bondingCurve) && <Row k={IDENTITY_LABELS.curve} v={<ExplorerLink value={m.bondingCurve} full />} />}
          {isV2Graduated(m) && m.ammPool && <Row k={IDENTITY_LABELS.v2Pool} v={<ExplorerLink value={m.ammPool} full />} />}
          {isV4Graduated(m) && (
            <>
              <Row k={IDENTITY_LABELS.v4PoolId} v={<ExplorerLink value={m.v4?.poolId ?? ""} kind="bytes32" full />} />
              <Row k={IDENTITY_LABELS.locker} v={<ExplorerLink value={m.v4?.locker ?? ""} full />} />
              <Row k={IDENTITY_LABELS.hook} v={<ExplorerLink value={m.v4?.hook ?? ""} full />} />
            </>
          )}
          <Row k={`${m.quote.symbol} quote asset`} v={<ExplorerLink value={m.quote.address} kind="token" full />} />
          <Row k="Creator" v={<ExplorerLink value={m.creator} full />} />
          <Row k="Pair id" v={<span className="mono">{shortAddress(m.pairId, 8)}</span>} />
        </dl>
        <h3 className="mt-4 text-sm font-semibold">Fees</h3>
        <dl className="mt-2 space-y-1.5">
          <Row k="Curve trading fee" v={formatBps((config?.protocol?.creatorFeeBps ?? 0) + (config?.protocol?.protocolFeeBps ?? 0))} />
          <Row k="Creator share" v={formatBps(config?.protocol?.creatorFeeBps ?? 0)} />
          <Row k="Protocol share" v={formatBps(config?.protocol?.protocolFeeBps ?? 0)} />
          <Row k={feeCopy.label} v={feeCopy.value} />
        </dl>
      </div>
    </div>
  );
}

function SocialLink({ href, icon, label }: { href: string; icon: React.ReactNode; label: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded border px-2 py-1 hover:bg-muted">
      {icon} {label}
    </a>
  );
}

function CreatorFees({ m }: { m: NonNullable<ReturnType<typeof useMarket>["data"]>["market"] }) {
  const { address } = useAccount();
  const tx = useTransaction();
  const isCreator = address && address.toLowerCase() === m.creator.toLowerCase();
  const { data: accrued, refetch } = useReadContract({
    address: m.bondingCurve as Address,
    abi: BondingCurveAbi,
    functionName: "creatorFeesAccrued",
    query: { enabled: Boolean(isCreator), refetchInterval: 8_000 },
  });
  const { data: claimed } = useReadContract({
    address: m.bondingCurve as Address,
    abi: BondingCurveAbi,
    functionName: "totalCreatorFeesClaimed",
    query: { enabled: Boolean(isCreator), refetchInterval: 15_000 },
  });
  if (!isCreator) return null;
  const claim = async () => {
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
      <Button size="sm" className="mt-3 w-full" variant="outline" disabled={!accrued || accrued === 0n || tx.busy} onClick={claim}>
        Claim fees
      </Button>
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
      <div className="grid grid-cols-4 gap-2 xl:grid-cols-8">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-14" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <Skeleton className="h-[360px]" />
        <Skeleton className="h-[460px]" />
      </div>
    </div>
  );
}
