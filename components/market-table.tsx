"use client";

import Link from "next/link";
import type { Market } from "@/lib/api/types";
import { PairAvatar } from "@/components/token-avatar";
import { MarketStatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCount, formatPercent, formatUsd, trendClass } from "@/lib/format";
import { ClientTime } from "@/components/client-time";
import { cn } from "@/lib/utils";

export function MarketTable({ markets, loading, emptyMessage = "No markets match these filters." }: { markets?: Market[]; loading?: boolean; emptyMessage?: string }) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full min-w-[980px] text-sm">
        <thead className="bg-[#12151B] text-[11px] tracking-normal text-[#A0A6AF]">
          <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left [&>th]:font-medium">
            <th>Pair</th>
            <th className="!text-right">Price</th>
            <th className="!text-right">Token 24h</th>
            <th className="!text-right">Quote 24h</th>
            <th className="!text-right">Relative</th>
            <th className="!text-right">Volume 24h</th>
            <th className="!text-right">Liquidity</th>
              <th className="!text-right">FDV</th>
            <th className="!text-right">Holders</th>
            <th className="!text-right">Health</th>
            <th>Status</th>
            <th className="!text-right">Age</th>
          </tr>
        </thead>
        <tbody>
          {loading &&
            Array.from({ length: 6 }).map((_, i) => (
              <tr key={i} className="border-t">
                <td colSpan={12} className="px-3 py-2.5">
                  <Skeleton className="h-6 w-full" />
                </td>
              </tr>
            ))}
          {!loading && markets?.length === 0 && (
            <tr className="border-t">
              <td colSpan={12} className="px-3 py-10 text-center text-muted-foreground">
                {emptyMessage}
              </td>
            </tr>
          )}
          {markets?.map((m) => (
            <tr key={m.pairId} className="border-t border-[#282D35] transition-colors duration-150 hover:bg-white/[0.045] motion-reduce:transition-none">
              <td className="px-3 py-2">
                <Link href={`/pairs/${m.pairId}`} className="flex items-center gap-3">
                  <PairAvatar base={m.base.symbol} quote={m.quote.symbol} baseLogo={m.base.logoUrl} size={28} />
                  <div className="leading-tight">
                    <p className="font-medium">
                      {m.base.symbol} <span className="text-muted-foreground">/</span> {m.quote.symbol}{" "}
                      {m.isPrimary ? <span className="text-[11px] font-normal text-[#F8FAFC]">Primary</span> : <span className="text-[11px] font-normal text-[#A0A6AF]">Secondary</span>}
                    </p>
                    <p className="text-[11px] text-muted-foreground">{m.base.name}</p>
                  </div>
                </Link>
              </td>
              <td className="tabular px-3 text-right">{formatUsd(m.priceUsd, false)}</td>
              <td className={cn("tabular px-3 text-right", trendClass(m.change24h))}>{m.change24h === null ? "—" : formatPercent(m.change24h, 1)}</td>
              <td className={cn("tabular px-3 text-right", trendClass(m.quoteChange24h))}>{m.quoteChange24h === null ? "—" : formatPercent(m.quoteChange24h, 1)}</td>
              <td className={cn("tabular px-3 text-right font-medium", trendClass(m.relative24h))}>{m.relative24h === null ? "—" : formatPercent(m.relative24h, 1)}</td>
              <td className="tabular px-3 text-right">{formatUsd(m.volume24hUsd)}</td>
              <td className="tabular px-3 text-right">{formatUsd(m.liquidityUsd)}</td>
              <td className="tabular px-3 text-right">{formatUsd(m.marketCapUsd)}</td>
              <td className="tabular px-3 text-right">{formatCount(m.holderCount)}</td>
              <td className="tabular px-3 text-right">
                <span className={cn(m.health >= 70 ? "text-emerald-300" : m.health >= 40 ? "text-amber-300" : "text-muted-foreground")}>{m.health}</span>
              </td>
              <td className="px-3">
                <MarketStatusBadge market={m} />
              </td>
              <td className="tabular px-3 text-right text-muted-foreground">
                <ClientTime date={m.createdAt} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
