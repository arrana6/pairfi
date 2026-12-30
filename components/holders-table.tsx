"use client";
import { useHolders } from "@/hooks/use-api";
import { QueryStatus } from "@/components/public-query-state";
import { ExplorerLink } from "@/components/explorer-link";
import { Pill } from "@/components/status-badge";
import { formatTokenAmount } from "@/lib/format";
export function HoldersTable({ pairId, symbol }: { pairId: string; symbol: string }) {
  const query = useHolders(pairId);
  const { data, view } = query;
  const status = <QueryStatus view={view} label="Holder data" retry={query.retry} empty="No holders indexed yet." />;
  if (!data?.holders.length) return status;
  return (
    <div className="overflow-x-auto rounded-md border">
      {status}<p className="p-3 text-xs">Top {data.holders.length} indexed holders of {symbol}. Shared across markets for this base token; population coverage is limited to this list. Unknown supply/share is —.</p>
      <table className="w-full text-xs">
        <thead className="bg-white/[0.03] text-[10px] uppercase tracking-wider text-muted-foreground">
          <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left">
            <th>#</th>
            <th>Wallet</th>
            <th className="!text-right">{symbol}</th>
            <th className="!text-right">Share</th>
          </tr>
        </thead>
        <tbody>
          {data.holders.map((h, i) => (
            <tr key={h.wallet} className="border-t">
              <td className="px-3 py-1.5 text-muted-foreground">{i + 1}</td>
              <td className="px-3">
                <span className="flex items-center gap-2">
                  <ExplorerLink value={h.wallet} />
                  {h.label && <Pill tone="violet">{h.label}</Pill>}
                </span>
              </td>
              <td className="tabular px-3 text-right">{formatTokenAmount(h.balance, 18, 2)}</td>
              <td className="tabular px-3 text-right">{h.share == null || !data.totalSupply || Number(data.totalSupply) <= 0 ? "—" : `${Number(h.share).toFixed(2)}%`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
