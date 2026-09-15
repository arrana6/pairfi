"use client";

import Link from "next/link";
import type { Market } from "@/lib/api/types";
import { PairAvatar } from "@/components/token-avatar";
import { MarketStatusBadge, Pill } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { IDENTITY_LABELS, isV2Graduated, isV4Graduated } from "@/lib/product/graduation";
import { PairIdentity } from "@/components/pair-identity";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatPercent, formatQuotePrice, formatUsdPrice, trendClass } from "@/lib/format";
import { activeChain, isTestnet } from "@/lib/chain/config";

export function PairHero({ market: m }: { market: Market }) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
      <PairAvatar base={m.base.symbol} quote={m.quote.symbol} baseLogo={m.base.logoUrl} size={48} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="sr-only">
            {m.base.symbol} / {m.quote.symbol}
          </h1>
          <PairIdentity base={m.base.symbol} quote={m.quote.symbol} size="lg" />
          {m.isPrimary ? <Pill tone="blue">Primary</Pill> : <Pill tone="neutral">Secondary</Pill>}
          <MarketStatusBadge market={m} />
          {isTestnet && <TestOracleBadge status={m.quote.oracleStatus} />}
          {m.quote.type === "STOCK_TOKEN" && <Pill tone="blue">{m.quote.symbol} Stock Token</Pill>}
          {m.flagged && <Pill tone="amber">Under review</Pill>}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {m.base.symbol} quoted in {m.quote.symbol} · {activeChain.name}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span>
            {IDENTITY_LABELS.token} <ExplorerLink value={m.base.address} kind="token" />
          </span>
          {m.bondingCurve && !/^0x0{40}$/i.test(m.bondingCurve) && (
            <span>
              {IDENTITY_LABELS.curve} <ExplorerLink value={m.bondingCurve} />
            </span>
          )}
          {isV2Graduated(m) && m.ammPool && (
            <span>
              {IDENTITY_LABELS.v2Pool} <ExplorerLink value={m.ammPool} />
            </span>
          )}
          {isV4Graduated(m) && m.v4?.poolId && (
            <span>
              {IDENTITY_LABELS.v4PoolId} <ExplorerLink value={m.v4.poolId} kind="bytes32" />
            </span>
          )}
          <span>
            Creator <ExplorerLink value={m.creator} />
          </span>
          <Link href={`/tokens/${m.base.address}`} className="text-foreground hover:underline">
            All {m.base.symbol} markets
          </Link>
        </div>
      </div>
      <Button asChild variant="outline" size="sm" className="shrink-0">
        <Link href={`/compare?a=${m.pairId}`}>Compare</Link>
      </Button>
    </div>
  );
}

export function PairPriceHero({ market: m }: { market: Market }) {
  return (
    <div className="rounded-md border bg-card p-4">
      <p className="kicker">Current price</p>
      <p className="tabular mt-1 text-3xl font-semibold tracking-tight">{formatUsdPrice(m.priceUsd)}</p>
      <p className="tabular mt-1 text-sm text-muted-foreground">
        {formatQuotePrice(m.priceQuote, m.quote.symbol)}
        <span className="px-1.5">·</span>
        <span className={trendClass(m.change24h)}>{m.change24h === null ? "—" : `${formatPercent(m.change24h, 2)} 24h`}</span>
      </p>
    </div>
  );
}

function TestOracleBadge({ status }: { status: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="inline-flex">
          <Pill tone="amber">Test oracle</Pill>
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-64 text-xs text-background">
        Quote USD uses PairFi testnet oracle infrastructure ({status.toLowerCase()}). This is not a production price feed.
      </TooltipContent>
    </Tooltip>
  );
}
