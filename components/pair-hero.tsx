import Link from "next/link";
import type { Market } from "@/lib/api/types";
import { PairAvatar } from "@/components/token-avatar";
import { MarketStatusBadge, assetTypeLabel, Pill } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { IDENTITY_LABELS, isV2Graduated, isV4Graduated } from "@/lib/product/graduation";
import { RelativePerformanceBlock } from "@/components/relative-performance";
import { PairIdentity } from "@/components/pair-identity";
import { Button } from "@/components/ui/button";
import { relativeFromMarket } from "@/lib/product/relative";
import { formatPercent, formatUsd, trendClass } from "@/lib/format";

export function PairHero({ market: m }: { market: Market }) {
  const priceQuote = Number(m.priceQuote);
  const legs = relativeFromMarket(m);

  return (
    <div className="space-y-4">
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
            {m.quote.type === "STOCK_TOKEN" && <Pill tone="blue">{m.quote.symbol} Stock Token</Pill>}
            {m.flagged && <Pill tone="amber">Under review</Pill>}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {m.base.name} quoted in{" "}
            <Link href={`/assets/${m.quote.address}`} className="text-foreground hover:underline">
              {m.quote.name}
            </Link>{" "}
            ({assetTypeLabel(m.quote.type)}) ·{" "}
            <Link href={`/tokens/${m.base.address}`} className="text-foreground hover:underline">
              All {m.base.symbol} markets
            </Link>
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
          </div>
        </div>
        <div className="sm:ml-auto sm:text-right">
          <Button asChild variant="outline" size="sm" className="mb-2">
            <Link href={`/compare?a=${m.pairId}`}>Compare</Link>
          </Button>
          <p className="kicker">Current price</p>
          <p className="tabular mt-1 text-2xl font-semibold">
            {priceQuote > 0 ? priceQuote.toPrecision(4) : "—"} <span className="text-base text-muted-foreground">{m.quote.symbol}</span>
          </p>
          <p className="tabular text-sm text-muted-foreground">
            {formatUsd(m.priceUsd)} USD reference · <span className={trendClass(m.change24h)}>{m.change24h === null ? "—" : formatPercent(m.change24h, 2)} 24h</span>
          </p>
        </div>
      </div>
      <RelativePerformanceBlock tokenSymbol={m.base.symbol} quoteSymbol={m.quote.symbol} legs={legs} />
    </div>
  );
}
