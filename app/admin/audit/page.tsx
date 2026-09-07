"use client";

import { useState } from "react";
import { useAdminQuery } from "@/hooks/use-admin";
import { AdminTable, EmptyRow, PageHeader } from "@/components/admin/admin-ui";
import { ExplorerLink } from "@/components/explorer-link";
import { Pill } from "@/components/status-badge";
import { Input } from "@/components/ui/input";
import { timeAgo } from "@/lib/format";

type Action = {
  id: string;
  wallet: string;
  role: string;
  action: string;
  target: string | null;
  oldValue: string | null;
  newValue: string | null;
  txHash: string | null;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  user: { label: string | null };
};

export default function AdminAudit() {
  const [wallet, setWallet] = useState("");
  const { data } = useAdminQuery<{ actions: Action[] }>("audit", `/api/admin/audit?limit=200${/^0x[0-9a-fA-F]{40}$/.test(wallet) ? `&wallet=${wallet}` : ""}`);
  return (
    <div>
      <PageHeader title="Audit logs" description="Every admin login, portal action and on-chain action executed from the portal. On-chain actions carry their transaction hash; indexed events remain the source of truth.">
        <Input value={wallet} onChange={(e) => setWallet(e.target.value)} placeholder="Filter by wallet 0x…" className="h-8 w-72 mono" />
      </PageHeader>
      <AdminTable columns={["Timestamp", "Wallet", "Role", "Action", "Target", "Old", "New", "Transaction", "Client"]} minWidth={1200}>
        {data && data.actions.length === 0 && <EmptyRow colSpan={9}>No admin actions recorded.</EmptyRow>}
        {data?.actions.map((a) => (
          <tr key={a.id}>
            <td className="whitespace-nowrap text-muted-foreground" title={new Date(a.createdAt).toISOString()}>
              {timeAgo(a.createdAt)}
            </td>
            <td>
              <ExplorerLink value={a.wallet} />
              {a.user.label && <p className="text-[10px] text-muted-foreground">{a.user.label}</p>}
            </td>
            <td>
              <div className="flex flex-wrap gap-1">
                {a.role.split(",").map((r) => (
                  <Pill key={r}>{r}</Pill>
                ))}
              </div>
            </td>
            <td className="mono">{a.action}</td>
            <td className="mono max-w-40 truncate" title={a.target ?? ""}>
              {a.target ?? "—"}
            </td>
            <td className="max-w-48 truncate" title={a.oldValue ?? ""}>
              {a.oldValue ?? "—"}
            </td>
            <td className="max-w-48 truncate" title={a.newValue ?? ""}>
              {a.newValue ?? "—"}
            </td>
            <td>{a.txHash ? <ExplorerLink value={a.txHash} kind="tx" /> : "—"}</td>
            <td className="max-w-40 truncate text-muted-foreground" title={a.userAgent ?? ""}>
              {a.ip ?? "—"}
            </td>
          </tr>
        ))}
      </AdminTable>
    </div>
  );
}
