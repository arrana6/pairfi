"use client";

import Link from "next/link";
import { useAdminQuery } from "@/hooks/use-admin";
import type { Market } from "@/lib/api/types";
import { AdminTable, EmptyRow, Metric, PageHeader, Panel } from "@/components/admin/admin-ui";
import { StatusBadge, Pill } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { formatTokenAmount, formatUsd } from "@/lib/format";
import { addresses } from "@/lib/chain/addresses";

export default function AdminLiquidity() {
  const { data } = useAdminQuery<{ markets: Market[] }>("markets-liq", "/api/admin/markets?sort=liquidity");
  const markets = data?.markets ?? [];
  const graduated = markets.filter((m) => m.status === "GRADUATED");
  const curve = markets.filter((m) => m.status !== "GRADUATED");
  const total = markets.reduce((s, m) => s + Number(m.liquidityUsd), 0);

  return (
    <div className="space-y-5">
      <PageHeader title="Liquidity" description="Curve liquidity = redeemable quote reserve. Graduated liquidity = Uniswap pool TVL; the graduation LP position is locked permanently in the LiquidityManager.">
        <span className="text-xs text-muted-foreground">
          LiquidityManager <ExplorerLink value={addresses.liquidityManager} />
        </span>
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Metric label="Total liquidity" value={formatUsd(total)} />
        <Metric label="On curves" value={formatUsd(curve.reduce((s, m) => s + Number(m.liquidityUsd), 0))} sub={`${curve.length} markets`} />
        <Metric label="In AMM pools" value={formatUsd(graduated.reduce((s, m) => s + Number(m.liquidityUsd), 0))} sub={`${graduated.length} pools`} />
        <Metric label="Lock policy" value="Permanent" sub="contract-enforced" />
      </div>
      <Panel title="Graduated pools">
        <AdminTable columns={["Market", "Pool", "Pool type", "Liquidity", "LP fee", "Lock", "Volume 24h"]} minWidth={900}>
          {graduated.length === 0 && <EmptyRow colSpan={7}>No graduated markets yet.</EmptyRow>}
          {graduated.map((m) => (
            <tr key={m.pairId}>
              <td>
                <Link href={`/pairs/${m.pairId}`} className="hover:underline">
                  {m.symbol}
                </Link>
              </td>
              <td>{m.ammPool ? <ExplorerLink value={m.ammPool} /> : "—"}</td>
              <td>Uniswap V2</td>
              <td className="tabular">{formatUsd(m.liquidityUsd)}</td>
              <td>0.30%</td>
              <td>
                <Pill tone="green">LOCKED · permanent</Pill>
              </td>
              <td className="tabular">{formatUsd(m.volume24hUsd)}</td>
            </tr>
          ))}
        </AdminTable>
      </Panel>
      <Panel title="Bonding-curve reserves">
        <AdminTable columns={["Market", "Status", "Quote reserve", "Graduation target", "Progress", "Tokens sold", "Liquidity (USD)"]} minWidth={900}>
          {curve.length === 0 && <EmptyRow colSpan={7}>No active curves.</EmptyRow>}
          {curve.map((m) => (
            <tr key={m.pairId}>
              <td>
                <Link href={`/pairs/${m.pairId}`} className="hover:underline">
                  {m.symbol}
                </Link>
              </td>
              <td>
                <StatusBadge status={m.status} />
              </td>
              <td className="tabular">
                {formatTokenAmount(m.curve.realQuoteReserve, m.quote.decimals, 4)} {m.quote.symbol}
              </td>
              <td className="tabular">
                {formatTokenAmount(m.curve.graduationTarget, m.quote.decimals, 2)} {m.quote.symbol}
              </td>
              <td className="tabular">{Math.round(m.graduationProgress * 100)}%</td>
              <td className="tabular">
                {formatTokenAmount(m.curve.tokensSold, 18, 0)} / {formatTokenAmount(m.curve.curveSupply, 18, 0)}
              </td>
              <td className="tabular">{formatUsd(m.liquidityUsd)}</td>
            </tr>
          ))}
        </AdminTable>
      </Panel>
    </div>
  );
}
