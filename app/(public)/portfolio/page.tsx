"use client";

import Link from "next/link";
import { useAccount } from "wagmi";
import { Wallet } from "lucide-react";
import { usePortfolio } from "@/hooks/use-api";
import { WalletButton } from "@/components/wallet-button";
import { StatusBadge } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatCount, formatPercent, formatTokenAmount, formatUsd, timeAgo, trendClass } from "@/lib/format";
import { cn } from "@/lib/utils";

export default function PortfolioPage() {
  const { address, isConnected } = useAccount();
  const { data, isLoading, isError, refetch } = usePortfolio(address);

  if (!isConnected) {
    return (
      <div id="account" className="mx-auto max-w-md rounded-md border border-dashed p-10 text-center">
        <Wallet className="mx-auto size-8 text-muted-foreground" />
        <h1 className="mt-3 text-lg font-semibold">Connect a wallet</h1>
        <p className="mt-1 text-sm text-muted-foreground">View your token holdings, PairFi positions, launched tokens and recent activity.</p>
        <div className="mt-4 flex justify-center">
          <WalletButton />
        </div>
      </div>
    );
  }

  if (isError) return <div role="alert" className="rounded-md border p-8 text-center">Portfolio is temporarily unavailable. <button className="text-primary" onClick={() => void refetch()}>Retry</button></div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Portfolio</h1>
          <p className="text-sm text-muted-foreground">
            <ExplorerLink value={address!} /> · Your PairFi holdings and activity. Values reflect the latest available prices.
          </p>
        </div>
      </div>

      {isLoading || !data ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Card label="Portfolio value" value={formatUsd(data.summary.valueUsd)} />
          <Card label="24h P&L" value={formatUsd(data.summary.pnl24hUsd)} sub={data.summary.pnl24hPct === null ? undefined : formatPercent(data.summary.pnl24hPct, 2)} tone={trendClass(data.summary.pnl24hUsd)} />
          <Card label="Unrealized P&L" value={formatUsd(data.summary.unrealizedPnlUsd)} tone={trendClass(data.summary.unrealizedPnlUsd)} />
          <Card label="Realized P&L" value={formatUsd(data.summary.realizedPnlUsd)} tone={trendClass(data.summary.realizedPnlUsd)} />
        </div>
      )}

      <Tabs defaultValue="positions">
        <TabsList>
          <TabsTrigger value="positions">Positions</TabsTrigger>
          <TabsTrigger value="created">Launched tokens</TabsTrigger>
          <TabsTrigger value="history">Recent activity</TabsTrigger>
        </TabsList>
        <TabsContent value="positions" className="pt-3">
          {!data ? (
            <Skeleton className="h-40" />
          ) : data.positions.length === 0 ? (
            <Empty>
              No positions yet.{" "}
              <Link href="/markets" className="text-primary hover:underline">
                Explore markets
              </Link>
            </Empty>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full min-w-[820px] text-sm">
                <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-muted-foreground">
                  <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left">
                    <th>Market</th>
                    <th className="!text-right">Quantity</th>
                    <th className="!text-right">Price</th>
                    <th className="!text-right">Value</th>
                    <th className="!text-right">Avg entry</th>
                    <th className="!text-right">Unrealized</th>
                    <th className="!text-right">Realized</th>
                    <th className="!text-right">24h</th>
                    <th className="!text-right">Relative</th>
                  </tr>
                </thead>
                <tbody>
                  {data.positions.map((p) => (
                    <tr key={p.pairId} className="border-t">
                      <td className="px-3 py-2">
                        <Link href={`/pairs/${p.pairId}`} className="flex items-center gap-2 hover:underline">
                          {p.symbol} <StatusBadge status={p.status} graduationKind={p.graduationKind} />
                        </Link>
                      </td>
                      <td className="tabular px-3 text-right">{formatTokenAmount(p.quantity, 18, 2)}</td>
                      <td className="tabular px-3 text-right">{formatUsd(p.priceUsd, false)}</td>
                      <td className="tabular px-3 text-right font-medium">{formatUsd(p.valueUsd)}</td>
                      <td className="tabular px-3 text-right">{p.averageEntryUsd ? formatUsd(p.averageEntryUsd, false) : "—"}</td>
                      <td className={cn("tabular px-3 text-right", trendClass(p.unrealizedPnlUsd))}>{p.unrealizedPnlUsd ? formatUsd(p.unrealizedPnlUsd) : "—"}</td>
                      <td className={cn("tabular px-3 text-right", trendClass(p.realizedPnlUsd))}>{p.realizedPnlUsd ? formatUsd(p.realizedPnlUsd) : "—"}</td>
                      <td className={cn("tabular px-3 text-right", trendClass(p.change24h))}>{formatPercent(p.change24h, 1)}</td>
                      <td className={cn("tabular px-3 text-right", trendClass(p.relative24h))}>{formatPercent(p.relative24h, 1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>
        <TabsContent value="created" className="pt-3">
          {!data ? (
            <Skeleton className="h-40" />
          ) : data.created.length === 0 ? (
            <Empty>
              You have not launched a market yet.{" "}
              <Link href="/launch" className="text-primary hover:underline">
                Launch one
              </Link>
            </Empty>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {data.created.map((c) => (
                <Link key={c.pairId} href={`/pairs/${c.pairId}`} className="rounded-md border bg-card p-4 hover:border-primary/40">
                  <div className="flex items-center justify-between">
                    <p className="font-semibold">{c.symbol}</p>
                    <StatusBadge status={c.status} graduationKind={c.graduationKind} />
                  </div>
                  <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <dt className="text-muted-foreground">Volume</dt>
                      <dd className="tabular font-medium">{formatUsd(c.volumeTotalUsd)}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Liquidity</dt>
                      <dd className="tabular font-medium">{formatUsd(c.liquidityUsd)}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Holders</dt>
                      <dd className="tabular font-medium">{formatCount(c.holderCount)}</dd>
                    </div>
                  </dl>
                  <p className="mt-3 text-[11px] text-muted-foreground">Creator fees are claimable from the pair page.</p>
                </Link>
              ))}
            </div>
          )}
        </TabsContent>
        <TabsContent value="history" className="pt-3">
          {!data ? (
            <Skeleton className="h-40" />
          ) : data.trades.length === 0 ? (
            <Empty>No trades yet.</Empty>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full min-w-[700px] text-sm">
                <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-muted-foreground">
                  <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left">
                    <th>Time</th>
                    <th>Market</th>
                    <th>Side</th>
                    <th>Venue</th>
                    <th className="!text-right">Amount</th>
                    <th className="!text-right">Value</th>
                    <th>Tx</th>
                  </tr>
                </thead>
                <tbody>
                  {data.trades.map((t) => (
                    <tr key={t.id} className="border-t">
                      <td className="px-3 py-2 text-muted-foreground">{timeAgo(t.timestamp)}</td>
                      <td className="px-3">
                        <Link href={`/pairs/${t.pairId}`} className="hover:underline">
                          {t.symbol}
                        </Link>
                      </td>
                      <td className="px-3">
                        <StatusBadge status={t.side} />
                      </td>
                      <td className="px-3">
                        <StatusBadge status={t.venue} />
                      </td>
                      <td className="tabular px-3 text-right">{formatTokenAmount(t.side === "BUY" ? t.amountOut : t.amountIn, 18, 2)}</td>
                      <td className="tabular px-3 text-right">{formatUsd(t.valueUsd)}</td>
                      <td className="px-3">
                        <ExplorerLink value={t.txHash} kind="tx" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Card({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded-md border bg-card px-4 py-3">
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={cn("tabular mt-1 text-xl font-semibold", tone)}>{value}</p>
      {sub && <p className={cn("tabular text-xs", tone)}>{sub}</p>}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">{children}</div>;
}
