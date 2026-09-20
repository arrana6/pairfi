"use client";

import Link from "next/link";
import type { Market } from "@/lib/api/types";
import { PairAvatar } from "@/components/token-avatar";
import { MarketStatusBadge, Pill } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { isV2Graduated, isV4Graduated } from "@/lib/product/graduation";
import { PairIdentity } from "@/components/pair-identity";
import { TokenSocialLinks } from "@/components/token-socials";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { activeChain, isTestnet } from "@/lib/chain/config";

export function PairHero({ market: m }: { market: Market }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
      <PairAvatar base={m.base.symbol} quote={m.quote.symbol} baseLogo={m.base.logoUrl} size={36} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <h1 className="sr-only">
            {m.base.symbol} / {m.quote.symbol}
          </h1>
          <PairIdentity base={m.base.symbol} quote={m.quote.symbol} size="md" showKicker={false} />
          <Pill tone="green">PairFi Native</Pill>
          {m.isPrimary ? <Pill tone="blue">Primary</Pill> : <Pill tone="neutral">Secondary</Pill>}
          <MarketStatusBadge market={m} />
          {isTestnet && <TestOracleBadge status={m.quote.oracleStatus} />}
          {m.quote.type === "STOCK_TOKEN" && <Pill tone="blue">{m.quote.symbol} Stock Token</Pill>}
          {m.flagged && <Pill tone="amber">Under review</Pill>}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {m.base.symbol} quoted in {m.quote.symbol} · {activeChain.name}
          {isTestnet ? ` · ${activeChain.id}` : ""}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>
            Token CA <ExplorerLink value={m.base.address} kind="token" />
          </span>
          {m.bondingCurve && !/^0x0{40}$/i.test(m.bondingCurve) && (
            <span>
              Bonding Curve CA <ExplorerLink value={m.bondingCurve} />
            </span>
          )}
          {isV2Graduated(m) && m.ammPool && (
            <span>
              V2 Pool <ExplorerLink value={m.ammPool} />
            </span>
          )}
          {isV4Graduated(m) && m.v4?.poolId && (
            <span>
              V4 Pool ID <ExplorerLink value={m.v4.poolId} kind="bytes32" />
            </span>
          )}
          <span>
            Creator <ExplorerLink value={m.creator} />
          </span>
          <Link href={`/tokens/${m.base.address}`} className="text-foreground hover:underline">
            All {m.base.symbol} markets
          </Link>
        </div>
        <TokenSocialLinks fields={m.base} className="mt-2" />
      </div>
      <Button asChild variant="outline" size="sm" className="shrink-0">
        <Link href={`/compare?a=${m.pairId}`}>Compare</Link>
      </Button>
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
