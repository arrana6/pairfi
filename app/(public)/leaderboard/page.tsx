"use client";

import { useState } from "react";
import { QueryStatus } from "@/components/public-query-state";
import Link from "next/link";
import { useLeaderboard } from "@/hooks/use-api";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { ExplorerLink } from "@/components/explorer-link";
import { formatCount, formatPercent, formatUsd, trendClass } from "@/lib/format";
import { cn } from "@/lib/utils";

export default function LeaderboardPage() {
  const query = useLeaderboard();
  const { data, view } = query;
  const [tab, setTab] = useState("traders");
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Leaderboard</h1>
        <p className="text-sm text-muted-foreground">Rankings derived from indexed trades and positions. Boards with insufficient data are hidden rather than shown misleadingly.</p>
      </div>
      <QueryStatus view={view} label="Leaderboard" retry={query.retry} />
      {view.state === "LOADING" ? (
        <Skeleton className="h-96" />
      ) : data ? (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="traders">Top traders</TabsTrigger>
            <TabsTrigger value="creators">Top creators</TabsTrigger>
            <TabsTrigger value="relative">Top relative traders</TabsTrigger>
            <TabsTrigger value="roi">Best ROI</TabsTrigger>
            <TabsTrigger value="volume">Highest volume</TabsTrigger>
          </TabsList>
          <TabsContent value="traders" className="pt-3">
            <Board
              rows={data.topTraders}
              columns={["Wallet", "Total P&L", "Realized", "Unrealized", "Markets", "Trades"]}
              render={(r) => [
                <ExplorerLink key="w" value={r.wallet} />,
                <span key="p" className={cn("tabular", trendClass(r.totalPnlUsd))}>{formatUsd(r.totalPnlUsd)}</span>,
                <span key="r" className={cn("tabular", trendClass(r.realizedPnlUsd))}>{formatUsd(r.realizedPnlUsd)}</span>,
                <span key="u" className={cn("tabular", trendClass(r.unrealizedPnlUsd))}>{formatUsd(r.unrealizedPnlUsd)}</span>,
                <span key="m" className="tabular">{r.markets}</span>,
                <span key="t" className="tabular">{r.trades}</span>,
              ]}
              empty="No trades indexed yet."
            />
          </TabsContent>
          <TabsContent value="creators" className="pt-3">
            <Board
              rows={data.topCreators}
              columns={["Creator", "Markets", "Volume", "Liquidity", "Holders"]}
              render={(r) => [
                <span key="w" className="flex flex-wrap items-center gap-2"><Link href={`/markets?creator=${r.wallet.toLowerCase()}`} className="hover:underline">Creator markets</Link><ExplorerLink value={r.wallet} /></span>,
                <span key="m" className="tabular">{r.markets}</span>,
                <span key="v" className="tabular">{formatUsd(r.volumeUsd)}</span>,
                <span key="l" className="tabular">{formatUsd(r.liquidityUsd)}</span>,
                <span key="h" className="tabular">{formatCount(r.holders)}</span>,
              ]}
              empty="No markets launched yet."
            />
          </TabsContent>
          <TabsContent value="relative" className="pt-3">
            <p className="mb-2 text-xs text-muted-foreground">{data.methodology.relative}</p>
            <Board
              rows={data.topRelative}
              columns={["Wallet", "Position", "Relative 24h"]}
              render={(r) => [
                <ExplorerLink key="w" value={r.wallet} />,
                <Link key="p" href={`/pairs/${r.pairId}`} className="hover:underline">
                  {r.pair}
                </Link>,
                <span key="r" className={cn("tabular", trendClass(r.relative24h))}>{formatPercent(r.relative24h, 2)}</span>,
              ]}
              empty="Relative performance requires 24h of history."
            />
          </TabsContent>
          <TabsContent value="roi" className="pt-3">
            <p className="mb-2 text-xs text-muted-foreground">{data.methodology.roi}</p>
            <Board
              rows={data.bestRoi}
              columns={["Wallet", "ROI", "Total P&L", "Trades"]}
              render={(r) => [
                <ExplorerLink key="w" value={r.wallet} />,
                <span key="roi" className={cn("tabular", trendClass(r.roi))}>{formatPercent(r.roi, 1)}</span>,
                <span key="p" className={cn("tabular", trendClass(r.totalPnlUsd))}>{formatUsd(r.totalPnlUsd)}</span>,
                <span key="t" className="tabular">{r.trades}</span>,
              ]}
              empty="No wallet meets the minimum activity threshold for ROI yet."
            />
          </TabsContent>
          <TabsContent value="volume" className="pt-3">
            <Board
              rows={data.highestVolume}
              columns={["Wallet", "Volume", "Trades", "Markets"]}
              render={(r) => [
                <ExplorerLink key="w" value={r.wallet} />,
                <span key="v" className="tabular">{formatUsd(r.volumeUsd)}</span>,
                <span key="t" className="tabular">{r.trades}</span>,
                <span key="m" className="tabular">{r.markets}</span>,
              ]}
              empty="No trades indexed yet."
            />
          </TabsContent>
        </Tabs>
      ) : null}
    </div>
  );
}

function Board<T>({ rows, columns, render, empty }: { rows?: T[]; columns: string[]; render: (r: T) => React.ReactNode[]; empty: string }) {
  if (!rows) return <p role="status">This ranking board is temporarily unavailable.</p>;
  if (!rows.length) return <div className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">{empty}</div>;
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-sm">
        <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-muted-foreground">
          <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left">
            <th>#</th>
            {columns.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t">
              <td className="px-3 py-2 text-muted-foreground">{i + 1}</td>
              {render(r).map((cell, j) => (
                <td key={j} className="px-3 py-2">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
