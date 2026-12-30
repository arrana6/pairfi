"use client";

import type { Market } from "@/lib/api/types";
import { PairAvatar } from "@/components/token-avatar";
import { MarketStatusBadge, Pill } from "@/components/status-badge";
import { PairIdentity } from "@/components/pair-identity";
import { TokenSocialLinks } from "@/components/token-socials";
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
          <Pill tone="green">DEXOMO Native</Pill>
          <MarketStatusBadge market={m} />
          {isTestnet && <TestOracleBadge status={m.quote.oracleStatus} />}
          {m.quote.type === "STOCK_TOKEN" && <Pill tone="blue">{m.quote.symbol} Stock Token</Pill>}
          {m.flagged && <Pill tone="amber">Under review</Pill>}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {m.base.symbol} quoted in {m.quote.symbol} · {activeChain.name}
          {isTestnet ? ` · ${activeChain.id}` : ""}
        </p>
        <TokenSocialLinks fields={m.base} className="mt-2" />
      </div>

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
        Quote USD uses DEXOMO testnet oracle infrastructure ({status.toLowerCase()}). This is not a production price feed.
      </TooltipContent>
    </Tooltip>
  );
}
