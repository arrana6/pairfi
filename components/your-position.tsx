"use client";

import { useMemo, type ReactNode } from "react";
import { useTransactionWallet } from "@/hooks/use-transaction-wallet";
import { formatUnits, type Address } from "viem";
import type { Market } from "@/lib/api/types";
import { usePairPosition } from "@/hooks/use-api";
import { useTokenBalance } from "@/hooks/use-token";
import {
  computePairPosition,
  presentPairPosition,
  type PairPositionAccounting,
} from "@/lib/position-accounting";
import { parsePlain, toScaledInt } from "@/lib/decimal-plain";
import { formatQuotePrice, formatTokenAmount, formatUsdPrice, trendClass } from "@/lib/format";
import { cn } from "@/lib/utils";

const USD_SCALE = 18;

export function YourPosition({ market: m, className }: { market: Market; className?: string }) {
  const { address, isConnected, walletMismatch } = useTransactionWallet();
  const { data, isFetching } = usePairPosition(m.pairId, address);
  const { data: onChain } = useTokenBalance(address ? (m.base.address as Address) : undefined, address);

  const view = useMemo(() => {
    if (!isConnected || !address) return null;
    const acc = data ? accountingFromApi(data) : computePairPosition([], m.pairId);
    return presentPairPosition({
      accounting: acc,
      onChainBalanceRaw: onChain ?? null,
      priceQuote: m.priceQuote,
      priceUsd: m.priceUsd,
      quoteDecimals: m.quote.decimals,
      quoteSymbol: m.quote.symbol,
    });
  }, [isConnected, address, data, onChain, m.pairId, m.priceQuote, m.priceUsd, m.quote.decimals, m.quote.symbol]);

  return (
    <div className={cn("flex flex-col gap-2 rounded-md border bg-card p-3", className)}>
      <p className="kicker">Your position</p>
      {!isConnected || !address ? (
        <p className="text-sm text-muted-foreground">{walletMismatch ? "Choose wallet to view your position." : "Sign in to view your position."}</p>
      ) : !view || (view.kind === "empty" && onChain === undefined && !data) ? (
        <p className="text-sm text-muted-foreground">Loading position…</p>
      ) : view.kind === "empty" ? (
        <p className="text-sm text-muted-foreground">No position yet.</p>
      ) : view.kind === "closed" ? (
        <div className="space-y-1.5 text-sm">
          <p className="text-muted-foreground">No open position.</p>
          {view.hasRealizedPnl && view.realizedPnlUsd ? (
            <Row label="Realized P&L" value={view.realizedPnlUsd} tone={view.realizedPnlUsd} />
          ) : null}
        </div>
      ) : view.kind === "indexing" ? (
        <div className="space-y-1.5 text-sm">
          <p className="tabular text-base font-semibold">{formatTokenAmount(view.quantityRaw, 18, 2)} {m.base.symbol}</p>
          <Row label="Current value" value={valueLine(view.currentValueUsd, view.currentValueQuote)} />
          <p className="text-xs text-muted-foreground">{view.disclaimer}</p>
        </div>
      ) : (
        <div className="space-y-1.5 text-sm">
          <p className="tabular text-base font-semibold">
            {formatTokenAmount(view.quantityRaw, 18, 2)} {m.base.symbol}
          </p>
          <Row label="Current value" value={valueLine(view.currentValueUsd, view.currentValueQuote)} />
          <Row
            label="Cost basis"
            value={costLine(view.costBasisQuoteRaw, m.quote.decimals, m.quote.symbol, data?.costBasisUsd ?? null, view.usdReliable)}
          />
          {view.averageEntryUsd || view.averageEntryQuote ? (
            <Row label="Avg. entry" value={view.averageEntryUsd ?? formatQuotePrice(view.averageEntryQuote, m.quote.symbol)} />
          ) : null}
          {view.kind === "open" && (view.unrealizedPnlUsd || view.unrealizedPnlQuote) ? (
            <Row
              label="Unrealized P&L"
              value={`${view.unrealizedPnlUsd ?? view.unrealizedPnlQuote}${view.unrealizedPnlPct ? ` (${view.unrealizedPnlPct})` : ""}`}
              tone={view.unrealizedPnlUsd ?? view.unrealizedPnlQuote}
            />
          ) : null}
          {view.hasRealizedPnl ? (
            <Row label="Realized P&L" value={view.realizedPnlUsd ?? view.realizedPnlQuote ?? "—"} tone={view.realizedPnlUsd ?? view.realizedPnlQuote} />
          ) : null}
          {view.disclaimer ? <p className="text-[11px] text-amber-200/80">{view.disclaimer}</p> : null}
          {isFetching ? <p className="text-[10px] text-muted-foreground">Refreshing indexed trades…</p> : null}
        </div>
      )}
    </div>
  );
}

function accountingFromApi(data: NonNullable<ReturnType<typeof usePairPosition>["data"]>): PairPositionAccounting {
  const usd = data.costBasisUsd ? parsePlain(data.costBasisUsd) : null;
  const realizedUsd = data.realizedPnlUsd ? parsePlain(data.realizedPnlUsd) : null;
  return {
    pairId: data.pairId,
    quantityRaw: BigInt(data.quantityRaw || "0"),
    costBasisQuoteRaw: BigInt(data.costBasisQuoteRaw || "0"),
    costBasisUsdRaw: data.usdComplete && usd ? toScaledInt(usd, USD_SCALE) : data.usdComplete ? 0n : null,
    realizedPnlQuoteRaw: BigInt(data.realizedPnlQuoteRaw || "0"),
    realizedPnlUsdRaw: data.usdComplete && realizedUsd ? toScaledInt(realizedUsd, USD_SCALE) : data.usdComplete ? 0n : null,
    totalBoughtQuoteRaw: 0n,
    totalSoldQuoteRaw: 0n,
    buyCount: data.buyCount,
    sellCount: data.sellCount,
    usdComplete: data.usdComplete,
  };
}

function valueLine(usd: string | null, quote: string | null) {
  if (usd && quote) return `${usd}`;
  return usd ?? quote ?? "—";
}

function costLine(
  costQuoteRaw: bigint,
  quoteDecimals: number,
  quoteSymbol: string,
  costUsd: string | null,
  usdReliable: boolean,
) {
  const quote = formatQuotePrice(formatUnits(costQuoteRaw, quoteDecimals), quoteSymbol);
  if (usdReliable && costUsd) return `${quote} · ${formatUsdPrice(costUsd)}`;
  return quote;
}

function Row({ label, value, tone }: { label: string; value: ReactNode; tone?: string | null }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("tabular text-right text-xs font-medium", tone ? trendClass(tone.startsWith("-") ? -1 : tone.startsWith("+") ? 1 : 0) : "")}>{value}</dd>
    </div>
  );
}

