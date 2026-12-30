"use client";

import Link from "next/link";
import { useTokens } from "@/hooks/use-api";
import { TokenAvatar } from "@/components/token-avatar";
import { Pill } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCount, timeAgo } from "@/lib/format";

export default function TokensPage() {
  const { data, isLoading, isError, refetch } = useTokens();

  return (
    <div className="space-y-6">
      <div>
        <p className="kicker">Assets</p>
        <h1 className="text-2xl font-semibold tracking-tight">Tokens</h1>
        <p className="text-sm text-muted-foreground">
          Each launched token has one contract address and can have multiple DEXOMO markets (for example ABC/WETH and ABC/USDG).
        </p>
      </div>
      {isLoading ? (
        <Skeleton className="h-64" />
      ) : isError ? (
        <div role="alert" className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">
          Token list could not be loaded. No tokens were filled in.{" "}
          <button type="button" className="rounded-sm underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" onClick={() => void refetch()}>Retry</button>
        </div>
      ) : !data?.tokens.length ? (
        <div className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">No launched tokens indexed yet.</div>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left">
                <th>Token</th>
                <th>Contract</th>
                <th>Markets</th>
                <th>Launched</th>
              </tr>
            </thead>
            <tbody>
              {data.tokens.map((t) => (
                <tr key={t.address} className="border-t">
                  <td className="px-3 py-2">
                    <Link href={`/tokens/${t.address}`} className="flex items-center gap-2 font-medium hover:underline">
                      <TokenAvatar symbol={t.symbol} logoUrl={t.logoUrl} size={24} />
                      {t.symbol}
                      <span className="text-muted-foreground">{t.name}</span>
                    </Link>
                  </td>
                  <td className="px-3">
                    <ExplorerLink value={t.address} kind="token" />
                  </td>
                  <td className="px-3">
                    <div className="flex flex-wrap gap-1">
                      {t.markets.map((m) => (
                        <Link key={m.pairId} href={`/pairs/${m.pairId}`}>
                          <Pill tone={m.isPrimary ? "blue" : "neutral"}>
                            {t.symbol}/{m.quote}
                            {m.isPrimary ? " · Primary" : ""}
                          </Pill>
                        </Link>
                      ))}
                      {!t.markets.length && <span className="text-muted-foreground">{formatCount(t.marketCount)}</span>}
                    </div>
                  </td>
                  <td className="px-3 text-muted-foreground">{timeAgo(t.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
