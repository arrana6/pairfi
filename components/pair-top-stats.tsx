"use client";

import type { Market } from "@/lib/api/types";
import { formatCount, formatPercent, formatQuotePrice, formatTokenAmount, formatUsd, formatUsdPrice, formatGraduationPct, toBigInt, trendClass, timeAgo } from "@/lib/format";
import { formatUnits } from "viem";
import { mulPlain, parsePlain, formatPlain, isZero } from "@/lib/decimal-plain";
import { Progress } from "@/components/ui/progress";
import { isV4Graduated } from "@/lib/product/graduation";
import { publicMarketStatusLabel } from "@/lib/home/public-copy";
import { cn } from "@/lib/utils";

/**
 * Combined current price + market stats.
 *
 * FDV = indexed price × totalSupply (circulating cap is not tracked).
 * 24h volume = summed indexed trade USD in the last 24 hours.
 * Liquidity on the curve = redeemable quote reserve × quote USD.
 * Holders = nonzero external token balances (protocol wallets excluded).
 * Trades = indexed trade count.
 * Graduation = max(quote reserve / target, tokens sold / curve supply).
 */
export function PairMarketOverview({ market: m }: { market: Market }) {
  return (
    <div className="rounded-md border bg-card p-4">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-stretch">
        <div className="min-w-0 lg:w-[280px] lg:shrink-0 lg:border-r lg:pr-6">
          <p className="kicker">Current price</p>
          <p className="tabular mt-1 break-all text-2xl font-semibold tracking-tight sm:text-3xl">{formatUsdPrice(m.priceUsd)}</p>
          <p className="tabular mt-1 break-all text-sm text-muted-foreground">{formatQuotePrice(m.priceQuote, m.quote.symbol)}</p>
        </div>
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
          <OverviewStat label="24H" value={m.change24h === null ? "—" : formatPercent(m.change24h, 2)} className={trendClass(m.change24h)} />
          <OverviewStat
            label="Liquidity"
            value={formatUsd(m.liquidityUsd)}
            hint={isV4Graduated(m) ? "Uniswap V4 pool liquidity (locked principal)" : m.status === "GRADUATED" ? "AMM pool TVL (both sides)" : "Redeemable quote reserve on the curve"}
          />
          <OverviewStat label="Volume" value={formatUsd(m.volume24hUsd)} hint="Summed indexed trade USD over the last 24 hours." />
          <OverviewStat label="Trades" value={formatCount(m.tradeCount)} hint="Indexed trade count." />
          <OverviewStat label="Age" value={timeAgo(m.createdAt)} />
          <OverviewStat label="Status" value={publicMarketStatusLabel(m.status)} />
        </div>
      </div>
    </div>
  );
}

export function PairGraduationCard({ market: m }: { market: Market }) {
  const onCurve = m.status === "ACTIVE_CURVE" || m.status === "GRADUATING";
  if (m.status === "GRADUATED") {
    return (
      <div className="rounded-md border bg-card p-4">
        <p className="kicker">Graduation</p>
        <p className="mt-1 text-sm font-medium">Graduated</p>
        <p className="mt-1 text-sm text-muted-foreground">
          This market left the bonding curve. The same token continues on the graduated pool.
        </p>
      </div>
    );
  }
  if (!onCurve) {
    return (
      <div className="rounded-md border bg-card p-4">
        <p className="kicker">Graduation</p>
        <p className="mt-1 text-sm text-muted-foreground">Bonding curve progress is unavailable for this market status.</p>
      </div>
    );
  }

  const raisedRaw = toBigInt(m.curve.realQuoteReserve);
  const targetRaw = toBigInt(m.curve.graduationTarget);
  const remainingRaw = targetRaw > raisedRaw ? targetRaw - raisedRaw : 0n;
  const raised = formatTokenAmount(m.curve.realQuoteReserve, m.quote.decimals, 6);
  const target = formatTokenAmount(m.curve.graduationTarget, m.quote.decimals, 6);
  const remaining = formatTokenAmount(remainingRaw.toString(), m.quote.decimals, 6);
  const usd = graduationUsd(m);
  const pct = m.graduationProgress * 100;
  const bar = Math.min(100, Math.max(0, pct));

  return (
    <div className="rounded-md border bg-card p-4">
      <p className="kicker">Bonding curve progress</p>
      <div className="mt-1 flex flex-wrap items-baseline gap-3">
        <p className="tabular text-2xl font-semibold">{formatGraduationPct(m.graduationProgress)}</p>
        <p className="tabular text-sm text-muted-foreground">
          {raised} / {target} {m.quote.symbol}
        </p>
        <p className="tabular text-sm text-muted-foreground">Remaining {remaining} {m.quote.symbol}</p>
      </div>
      {usd ? (
        <p className="tabular mt-1 text-sm text-muted-foreground">
          {usd.raised} / {usd.target} target
        </p>
      ) : null}
      <Progress value={bar} className="mt-3 h-1.5" />
    </div>
  );
}

function graduationUsd(m: Market): { raised: string; target: string } | null {
  if (!m.quote.priceUsd || m.quote.oracleStatus === "HALTED") return null;
  const px = parsePlain(m.quote.priceUsd);
  if (!px || isZero(px)) return null;
  const raised = parsePlain(formatUnits(toBigInt(m.curve.realQuoteReserve), m.quote.decimals));
  const target = parsePlain(formatUnits(toBigInt(m.curve.graduationTarget), m.quote.decimals));
  if (!raised || !target) return null;
  const raisedUsd = mulPlain(raised, px);
  const targetUsd = mulPlain(target, px);
  return {
    raised: formatUsd(formatPlain(raisedUsd, { maxFrac: 2, minFrac: 0 }), false),
    target: formatUsd(formatPlain(targetUsd, { maxFrac: 2, minFrac: 0 }), false),
  };
}

export { formatGraduationPct } from "@/lib/format";

function OverviewStat({ label, value, hint, className }: { label: string; value: string; hint?: string; className?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground" title={hint}>
        {label}
      </p>
      <p className={cn("tabular mt-0.5 truncate text-sm font-semibold", className)}>{value}</p>
    </div>
  );
}
