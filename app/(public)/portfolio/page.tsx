"use client";

import Link from "next/link";
import { Wallet } from "lucide-react";
import { usePortfolio } from "@/hooks/use-api";
import { useTransactionWallet } from "@/hooks/use-transaction-wallet";
import { CreatorAccess } from "@/components/creator-access";
import { WalletButton } from "@/components/wallet-button";
import { StatusBadge } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Portfolio } from "@/lib/api/types";
import { formatPercent, formatTokenAmount, formatUsd, timeAgo, trendClass } from "@/lib/format";
import { cn } from "@/lib/utils";

export default function PortfolioPage() {
  const { address, isConnected, walletMismatch } = useTransactionWallet();
  const { data, isLoading, isError, refetch } = usePortfolio(address);

  if (!isConnected || !address) {
    return (
      <div id="account" className="mx-auto max-w-md rounded-md border border-dashed p-10 text-center">
        <Wallet className="mx-auto size-8 text-muted-foreground" />
        <h1 className="mt-3 text-lg font-semibold">{walletMismatch ? "Choose wallet to view your portfolio" : "Sign in to your portfolio"}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{walletMismatch ? "A wallet is connected, but it is not the selected account for this session." : "View your token holdings, DEXOMO positions, launched tokens and recent activity."}</p>
        <div className="mt-4 flex justify-center">
          <WalletButton />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div id="account" className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="kicker text-primary">Portfolio</p>
          <h1 className="text-2xl font-semibold tracking-tight">Portfolio</h1>
          <p className="text-sm text-muted-foreground">
            <ExplorerLink value={address} /> · DEXOMO holdings and activity for this wallet. Values use the latest indexed prices returned for this wallet. Missing prices stay unavailable.
          </p>
        </div>
      </div>

      <CreatorAccess wallet={address} />

      {isError ? (
        <div role="alert" className="rounded-md border p-8 text-center">Portfolio is temporarily unavailable. <button type="button" aria-label="Retry loading portfolio" className="rounded-sm text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50" onClick={() => void refetch()}>Retry</button></div>
      ) : (
        <>
          <Tabs defaultValue="overview">
            <TabsList className="h-auto w-full flex-wrap justify-start">
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="holdings">Holdings</TabsTrigger>
              <TabsTrigger value="positions">Positions</TabsTrigger>
              <TabsTrigger value="launches">My Launches</TabsTrigger>
              <TabsTrigger value="activity">Recent Activity</TabsTrigger>
            </TabsList>
            <TabsContent value="overview" className="pt-3">
              {isLoading || !data ? (
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-20" />)}</div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <Card label="Portfolio value" value={formatUsd(data.summary.valueUsd)} />
                    <Card label="24h P&L" value={formatUsd(data.summary.pnl24hUsd)} sub={data.summary.pnl24hPct === null ? undefined : formatPercent(data.summary.pnl24hPct, 2)} tone={trendClass(data.summary.pnl24hUsd)} />
                    <Card label="Unrealized P&L" value={formatUsd(data.summary.unrealizedPnlUsd)} tone={trendClass(data.summary.unrealizedPnlUsd)} />
                    <Card label="Realized P&L" value={formatUsd(data.summary.realizedPnlUsd)} tone={trendClass(data.summary.realizedPnlUsd)} />
                  </div>
                  <p className="text-sm text-muted-foreground">{data.summary.positions} holding{data.summary.positions === 1 ? "" : "s"} · {data.trades.length} recent trades · {(data.created ?? []).length} launches</p>
                </div>
              )}
            </TabsContent>
            <TabsContent value="holdings" className="pt-3">
              {!data ? <Skeleton className="h-40" /> : data.positions.length === 0 ? <Empty>No holdings yet. <Link href="/markets" className="text-primary hover:underline">Explore Markets</Link></Empty> : <HoldingList rows={data.positions} />}
            </TabsContent>
            <TabsContent value="positions" className="pt-3">
              {!data ? <Skeleton className="h-40" /> : positionRows(data.positions).length === 0 ? <Empty>No positions</Empty> : <PositionList rows={positionRows(data.positions)} />}
            </TabsContent>
            <TabsContent value="launches" className="pt-3">
              {!data ? <Skeleton className="h-40" /> : (data.created ?? []).length === 0 ? <Empty>No creator launches. <Link href="/launchpad" className="text-primary hover:underline">Open Launchpad preview</Link></Empty> : <LaunchList rows={data.created} />}
            </TabsContent>
            <TabsContent value="activity" className="pt-3">
              {!data ? <Skeleton className="h-40" /> : data.trades.length === 0 ? <Empty>No trades yet</Empty> : <ActivityList rows={data.trades} />}
            </TabsContent>
          </Tabs>
        </>
      )}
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

function positionRows(rows: Portfolio["positions"]) {
  return rows.filter((p) => p.averageEntryUsd != null && p.averageEntryUsd !== "" || p.unrealizedPnlUsd != null && p.unrealizedPnlUsd !== "" || p.realizedPnlUsd != null && p.realizedPnlUsd !== "");
}

function HoldingList({ rows }: { rows: Portfolio["positions"] }) {
  return (
    <>
      <div className="space-y-2 md:hidden">
        {rows.map((p) => (
          <Link key={p.pairId} href={`/pairs/${p.pairId}`} className="block rounded-md border bg-card p-3">
            <div className="flex items-center justify-between gap-2"><span className="font-medium">{p.symbol}</span><StatusBadge status={p.status} graduationKind={p.graduationKind} /></div>
            <dl className="mt-2 grid grid-cols-3 gap-2 text-xs"><Stat k="Quantity" v={formatTokenAmount(p.quantity, 18, 2)} /><Stat k="Price" v={formatUsd(p.priceUsd, false)} /><Stat k="Value" v={formatUsd(p.valueUsd)} /></dl>
          </Link>
        ))}
      </div>
      <div className="hidden overflow-x-auto rounded-md border md:block">
        <table className="w-full text-sm">
          <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-muted-foreground"><tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left"><th>Market</th><th className="!text-right">Quantity</th><th className="!text-right">Price</th><th className="!text-right">Value</th></tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.pairId} className="border-t">
                <td className="px-3 py-2"><Link href={`/pairs/${p.pairId}`} className="inline-flex items-center gap-2 hover:underline">{p.symbol} <StatusBadge status={p.status} graduationKind={p.graduationKind} /></Link></td>
                <td className="tabular px-3 text-right">{formatTokenAmount(p.quantity, 18, 2)}</td>
                <td className="tabular px-3 text-right">{formatUsd(p.priceUsd, false)}</td>
                <td className="tabular px-3 text-right font-medium">{formatUsd(p.valueUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function PositionList({ rows }: { rows: Portfolio["positions"] }) {
  return (
    <>
      <div className="space-y-2 md:hidden">
        {rows.map((p) => (
          <Link key={p.pairId} href={`/pairs/${p.pairId}`} className="block rounded-md border bg-card p-3">
            <p className="font-medium">{p.symbol}</p>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-xs">
              <Stat k="Avg entry" v={p.averageEntryUsd ? formatUsd(p.averageEntryUsd, false) : "—"} />
              <Stat k="Unrealized" v={p.unrealizedPnlUsd != null && p.unrealizedPnlUsd !== "" ? formatUsd(p.unrealizedPnlUsd) : "—"} className={trendClass(p.unrealizedPnlUsd)} />
              <Stat k="Realized" v={p.realizedPnlUsd != null && p.realizedPnlUsd !== "" ? formatUsd(p.realizedPnlUsd) : "—"} className={trendClass(p.realizedPnlUsd)} />
              <Stat k="24h" v={formatPercent(p.change24h, 1)} className={trendClass(p.change24h)} />
            </dl>
          </Link>
        ))}
      </div>
      <div className="hidden overflow-x-auto rounded-md border md:block">
        <table className="w-full text-sm">
          <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-muted-foreground"><tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left"><th>Market</th><th className="!text-right">Avg entry</th><th className="!text-right">Unrealized</th><th className="!text-right">Realized</th><th className="!text-right">24h</th></tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.pairId} className="border-t">
                <td className="px-3 py-2"><Link href={`/pairs/${p.pairId}`} className="hover:underline">{p.symbol}</Link></td>
                <td className="tabular px-3 text-right">{p.averageEntryUsd ? formatUsd(p.averageEntryUsd, false) : "—"}</td>
                <td className={cn("tabular px-3 text-right", trendClass(p.unrealizedPnlUsd))}>{p.unrealizedPnlUsd != null && p.unrealizedPnlUsd !== "" ? formatUsd(p.unrealizedPnlUsd) : "—"}</td>
                <td className={cn("tabular px-3 text-right", trendClass(p.realizedPnlUsd))}>{p.realizedPnlUsd != null && p.realizedPnlUsd !== "" ? formatUsd(p.realizedPnlUsd) : "—"}</td>
                <td className={cn("tabular px-3 text-right", trendClass(p.change24h))}>{formatPercent(p.change24h, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function LaunchList({ rows }: { rows: Portfolio["created"] }) {
  return (
    <div className="space-y-2">
      {rows.map((p) => (
        <Link key={p.pairId} href={`/pairs/${p.pairId}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card p-3 text-sm">
          <span className="font-medium">{p.symbol}</span>
          <span className="flex items-center gap-2"><StatusBadge status={p.status} graduationKind={p.graduationKind} /><span className="tabular text-xs text-muted-foreground">{formatUsd(p.liquidityUsd)} liquidity</span></span>
        </Link>
      ))}
    </div>
  );
}

function ActivityList({ rows }: { rows: Portfolio["trades"] }) {
  return (
    <>
      <div className="space-y-2 md:hidden">
        {rows.map((t) => (
          <div key={t.id} className="rounded-md border bg-card p-3 text-sm">
            <div className="flex items-center justify-between gap-2"><Link href={`/pairs/${t.pairId}`} className="font-medium hover:underline">{t.symbol}</Link><StatusBadge status={t.side} /></div>
            <p className="mt-1 text-xs text-muted-foreground">{timeAgo(t.timestamp)} · {formatUsd(t.valueUsd)}</p>
            <div className="mt-2"><ExplorerLink value={t.txHash} kind="tx" /></div>
          </div>
        ))}
      </div>
      <div className="hidden overflow-x-auto rounded-md border md:block">
        <table className="w-full text-sm">
          <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-muted-foreground"><tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left"><th>Time</th><th>Market</th><th>Side</th><th className="!text-right">Amount</th><th className="!text-right">Value</th><th>Tx</th></tr></thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className="border-t">
                <td className="px-3 py-2 text-muted-foreground">{timeAgo(t.timestamp)}</td>
                <td className="px-3"><Link href={`/pairs/${t.pairId}`} className="hover:underline">{t.symbol}</Link></td>
                <td className="px-3"><StatusBadge status={t.side} /></td>
                <td className="tabular px-3 text-right">{formatTokenAmount(t.side === "BUY" ? t.amountOut : t.amountIn, 18, 2)}</td>
                <td className="tabular px-3 text-right">{formatUsd(t.valueUsd)}</td>
                <td className="px-3"><ExplorerLink value={t.txHash} kind="tx" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Stat({ k, v, className }: { k: string; v: string; className?: string }) {
  return <div className="min-w-0"><dt className="text-muted-foreground">{k}</dt><dd className={cn("tabular truncate", className)}>{v}</dd></div>;
}
