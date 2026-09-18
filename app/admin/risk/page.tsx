"use client";

import { useState } from "react";
import Link from "next/link";
import { useAdminMutation, useAdminQuery } from "@/hooks/use-admin";
import type { Market } from "@/lib/api/types";
import { AdminTable, EmptyRow, Metric, PageHeader, Panel } from "@/components/admin/admin-ui";
import { MarketStatusBadge, StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { formatCount, formatUsd, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

type Alert = {
  id: string;
  type: string;
  severity: string;
  status: string;
  message: string;
  createdAt: string;
  pair: { pairId: string; symbol: string; status: string; liquidityUsd: string; volume24hUsd: string } | null;
  assetRel: { address: string; symbol: string; oracleStatus: string } | null;
};

export default function AdminRisk() {
  const [filter, setFilter] = useState<string>("");
  const { data } = useAdminQuery<{ alerts: Alert[] }>("risk", `/api/admin/risk${filter ? `?status=${filter}` : ""}`);
  const { data: markets } = useAdminQuery<{ markets: Market[] }>("markets-risk", "/api/admin/markets?sort=liquidity");
  const update = useAdminMutation<{ id: string; status: string }>("/api/admin/risk", "PATCH");

  const open = data?.alerts.filter((a) => a.status === "OPEN").length ?? 0;
  const review = data?.alerts.filter((a) => a.status === "REVIEW").length ?? 0;
  const critical = data?.alerts.filter((a) => a.severity === "CRITICAL" && ["OPEN", "REVIEW"].includes(a.status)).length ?? 0;

  return (
    <div className="space-y-5">
      <PageHeader title="Risk" description="Continuous monitoring: oracle freshness, liquidity, volume spikes and market status. Alerts are signals for review — never accusations.">
        <div className="flex gap-1 text-xs">
          {["", "OPEN", "REVIEW", "RESOLVED", "DISMISSED"].map((s) => (
            <button key={s} type="button" onClick={() => setFilter(s)} className={cn("rounded border px-2 py-1", filter === s ? "border-primary bg-primary/10" : "hover:bg-muted")}>
              {s || "All"}
            </button>
          ))}
        </div>
      </PageHeader>
      <div className="grid grid-cols-3 gap-3">
        <Metric label="Open alerts" value={open} tone={open ? "text-rose-300" : undefined} />
        <Metric label="In review" value={review} tone={review ? "text-amber-300" : undefined} />
        <Metric label="Critical" value={critical} tone={critical ? "text-rose-300" : undefined} />
      </div>

      <Panel title="Risk alerts">
        <AdminTable columns={["When", "Severity", "Type", "Subject", "Message", "Status", "Actions"]} minWidth={900}>
          {data && data.alerts.length === 0 && <EmptyRow colSpan={7}>No alerts{filter ? ` with status ${filter}` : ""}.</EmptyRow>}
          {data?.alerts.map((a) => (
            <tr key={a.id}>
              <td className="text-muted-foreground">{timeAgo(a.createdAt)}</td>
              <td>
                <StatusBadge status={a.severity} />
              </td>
              <td className="mono">{a.type}</td>
              <td>
                {a.pair ? (
                  <Link href={`/pairs/${a.pair.pairId}`} className="hover:underline">
                    {a.pair.symbol}
                  </Link>
                ) : a.assetRel ? (
                  <Link href={`/assets/${a.assetRel.address}`} className="hover:underline">
                    {a.assetRel.symbol}
                  </Link>
                ) : (
                  "—"
                )}
              </td>
              <td className="max-w-md">{a.message}</td>
              <td>
                <StatusBadge status={a.status} />
              </td>
              <td>
                <div className="flex gap-1">
                  {a.status !== "REVIEW" && a.status !== "RESOLVED" && (
                    <Button size="xs" variant="ghost" onClick={() => update.mutate({ id: a.id, status: "REVIEW" })}>
                      Review
                    </Button>
                  )}
                  {a.status !== "RESOLVED" && (
                    <Button size="xs" variant="ghost" onClick={() => update.mutate({ id: a.id, status: "RESOLVED" })}>
                      Resolve
                    </Button>
                  )}
                  {a.status !== "DISMISSED" && a.status !== "RESOLVED" && (
                    <Button size="xs" variant="ghost" onClick={() => update.mutate({ id: a.id, status: "DISMISSED" })}>
                      Dismiss
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </AdminTable>
      </Panel>

      <Panel title="Market risk matrix" description="Health, oracle, liquidity and status per market. No manual price controls exist in the protocol.">
        <AdminTable columns={["Market", "Status", "Health", "Oracle", "Liquidity", "Volume 24h", "Holders", "Unique traders"]} minWidth={900}>
          {markets?.markets.map((m) => (
            <tr key={m.pairId}>
              <td>
                <Link href={`/pairs/${m.pairId}`} className="hover:underline">
                  {m.symbol}
                </Link>
              </td>
              <td>
                <MarketStatusBadge market={m} />
              </td>
              <td className={cn("tabular", m.health >= 70 ? "text-emerald-300" : m.health >= 40 ? "text-amber-300" : "text-rose-300")}>{m.health}/100</td>
              <td>
                <StatusBadge status={m.quote.oracleStatus} />
              </td>
              <td className={cn("tabular", Number(m.liquidityUsd) < 1000 && m.status === "GRADUATED" && "text-amber-300")}>{formatUsd(m.liquidityUsd)}</td>
              <td className="tabular">{formatUsd(m.volume24hUsd)}</td>
              <td className="tabular">{formatCount(m.holderCount)}</td>
              <td className="tabular">{formatCount(m.uniqueTraders)}</td>
            </tr>
          ))}
          {markets && markets.markets.length === 0 && <EmptyRow colSpan={8}>No markets.</EmptyRow>}
        </AdminTable>
      </Panel>
    </div>
  );
}
