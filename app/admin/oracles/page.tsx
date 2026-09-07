"use client";

import { Area, AreaChart, ResponsiveContainer, YAxis } from "recharts";
import { useAdminQuery } from "@/hooks/use-admin";
import { AdminTable, EmptyRow, PageHeader, Panel } from "@/components/admin/admin-ui";
import { StatusBadge, assetTypeLabel } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { formatPercent, formatUsd, timeAgo, trendClass } from "@/lib/format";
import { cn } from "@/lib/utils";

type OracleRow = {
  address: string;
  symbol: string;
  type: string;
  oracle: string | null;
  priceUsd: string | null;
  lastUpdate: string | null;
  deviation1h: number | null;
  status: string;
  registryStatus: string;
  marketCount: number;
  history: { t: string; p: number; s: string }[];
  policy: string;
};

export default function AdminOracles() {
  const { data } = useAdminQuery<{ oracles: OracleRow[]; deviationThresholdPct: number }>("oracles", "/api/admin/oracles");
  return (
    <div className="space-y-5">
      <PageHeader title="Oracles" description={`Chainlink-style feeds per quote asset. DEVIATING flags a move over ${data?.deviationThresholdPct ?? 10}% in one hour. Predefined stale-feed behaviour: block new launches, keep existing markets alive.`} />
      <Panel title="Feed status">
        <AdminTable columns={["Asset", "Oracle", "Last update", "Price", "Deviation 1h", "Status", "Registry", "Markets", "24h"]} minWidth={1000}>
          {data && data.oracles.length === 0 && <EmptyRow colSpan={9}>No assets registered.</EmptyRow>}
          {data?.oracles.map((o) => (
            <tr key={o.address}>
              <td>
                <p className="font-medium">{o.symbol}</p>
                <p className="text-[10px] text-muted-foreground">{assetTypeLabel(o.type)}</p>
              </td>
              <td>{o.oracle ? <ExplorerLink value={o.oracle} /> : <span className="text-rose-300">none</span>}</td>
              <td className="text-muted-foreground">{o.lastUpdate ? timeAgo(o.lastUpdate) : "—"}</td>
              <td className="tabular">{formatUsd(o.priceUsd, false)}</td>
              <td className={cn("tabular", trendClass(o.deviation1h))}>{o.deviation1h === null ? "—" : formatPercent(o.deviation1h, 2)}</td>
              <td>
                <StatusBadge status={o.status} />
              </td>
              <td>
                <StatusBadge status={o.registryStatus} />
              </td>
              <td className="tabular">{o.marketCount}</td>
              <td className="w-32">
                <div className="h-8">
                  {o.history.length > 1 && (
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={o.history}>
                        <YAxis domain={["auto", "auto"]} hide />
                        <Area dataKey="p" stroke="oklch(0.8 0.14 80)" fill="oklch(0.8 0.14 80 / 0.2)" isAnimationActive={false} dot={false} />
                      </AreaChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </AdminTable>
      </Panel>
      <Panel title="Stale-feed policy">
        <p className="text-xs text-muted-foreground">{data?.oracles[0]?.policy ?? "When a feed is stale or halted, PairFiFactory.previewCurve reverts so no new market can be sized from bad data. Existing markets keep trading; the UI shows the last good valuation with a warning. Oracle replacement goes through AssetRegistry.setOracle (super admin, multisig + timelock)."}</p>
      </Panel>
    </div>
  );
}
