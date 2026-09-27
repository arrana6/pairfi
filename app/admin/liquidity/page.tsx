"use client";

import Link from "next/link";
import { useAdminQuery } from "@/hooks/use-admin";
import type { Market } from "@/lib/api/types";
import { AdminTable, EmptyRow, Metric, PageHeader, Panel } from "@/components/admin/admin-ui";
import { MarketStatusBadge, Pill } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { formatTokenAmount, formatUsd } from "@/lib/format";
import { IDENTITY_LABELS, adminPoolKindLabel, formatV4FeeTier, isV2Graduated, isV4Graduated } from "@/lib/product/graduation";
import { addresses } from "@/lib/chain/addresses";

export default function AdminLiquidity() {
  const { data } = useAdminQuery<{ markets: Market[] }>("markets-liq", "/api/admin/markets?sort=liquidity");
  const markets = data?.markets ?? [];
  const graduated = markets.filter((m) => m.status === "GRADUATED");
  const curve = markets.filter((m) => m.status !== "GRADUATED");
  const total = markets.reduce((s, m) => s + Number(m.liquidityUsd), 0);

  return (
    <div className="space-y-5">
      <PageHeader title="Liquidity" description="Curve liquidity = redeemable quote reserve. Graduated V2 = Uniswap V2 TVL locked in LiquidityManager. Graduated V4 = Uniswap V4 principal locked in GraduationLocker. Graduation principal cannot be withdrawn from this page.">
        <span className="text-xs text-muted-foreground">
          LiquidityManager <ExplorerLink value={addresses.liquidityManager} />
        </span>
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Metric label="Total liquidity" value={formatUsd(total)} />
        <Metric label="On curves" value={formatUsd(curve.reduce((s, m) => s + Number(m.liquidityUsd), 0))} sub={`${curve.length} markets`} />
        <Metric label="Graduated pools" value={formatUsd(graduated.reduce((s, m) => s + Number(m.liquidityUsd), 0))} sub={`${graduated.length} markets`} />
        <Metric label="Lock policy" value="Permanent" sub="contract-enforced" />
      </div>
      <Panel title="Graduated pools">
        <AdminTable columns={["Market", "Kind", "Pool / Pool ID", "Locker / hook", "Liquidity", "Fee", "Lock", "Volume 24h"]} minWidth={1080}>
          {graduated.length === 0 && <EmptyRow colSpan={8}>No graduated markets yet.</EmptyRow>}
          {graduated.map((m) => (
            <GraduatedRow key={m.pairId} m={m} />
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
                <MarketStatusBadge market={m} />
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

function GraduatedRow({ m }: { m: Market }) {
  const v4 = isV4Graduated(m);
  return (
    <tr>
      <td>
        <Link href={`/pairs/${m.pairId}`} className="hover:underline">
          {m.symbol}
        </Link>
      </td>
      <td>{adminPoolKindLabel(m)}</td>
      <td>
        {v4 && m.v4?.poolId ? (
          <ExplorerLink value={m.v4.poolId} kind="bytes32" />
        ) : m.ammPool ? (
          <ExplorerLink value={m.ammPool} />
        ) : (
          "—"
        )}
      </td>
      <td>
        {v4 && m.v4 ? (
          <div className="space-y-0.5">
            <div>
              {IDENTITY_LABELS.locker} <ExplorerLink value={m.v4.locker} />
            </div>
            <div>
              {IDENTITY_LABELS.hook} <ExplorerLink value={m.v4.hook} />
            </div>
          </div>
        ) : (
          "—"
        )}
      </td>
      <td className="tabular">{formatUsd(m.liquidityUsd)}</td>
      <td>{v4 ? formatV4FeeTier(m.v4?.fee) : isV2Graduated(m) ? "0.30%" : "—"}</td>
      <td>
        <Pill tone="green">LOCKED · permanent</Pill>
      </td>
      <td className="tabular">{formatUsd(m.volume24hUsd)}</td>
    </tr>
  );
}
