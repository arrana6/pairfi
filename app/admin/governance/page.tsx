"use client";

import { useState } from "react";
import { Copy, Check } from "lucide-react";
import { useAdminMutation, useAdminQuery } from "@/hooks/use-admin";
import { AdminTable, EmptyRow, PageHeader, Panel, KV } from "@/components/admin/admin-ui";
import { StatusBadge } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { timeAgo } from "@/lib/format";

type Proposal = {
  id: string;
  kind: string;
  title: string;
  description: string | null;
  target: string;
  calldata: string;
  value: string;
  decoded: Record<string, unknown> | null;
  status: string;
  createdBy: string;
  safeTxHash: string | null;
  txHash: string | null;
  createdAt: string;
};

export default function AdminGovernance() {
  const { data } = useAdminQuery<{ proposals: Proposal[] }>("proposals", "/api/admin/proposals");
  const update = useAdminMutation<{ id: string; status: string; txHash?: string; safeTxHash?: string }>("/api/admin/proposals", "PATCH");
  const [hashes, setHashes] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState<string | null>(null);

  const copy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(id);
    setTimeout(() => setCopied(null), 1200);
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Governance" description="Multisig / timelock proposals prepared from the portal. Signers load target + calldata into the Safe; once executed, record the transaction hash here. Recommended setup: 5 signers, 3 required." />
      <Panel title="Proposals">
        <AdminTable columns={["Proposal", "Kind", "Status", "Created", "By", "Calldata", "Execution"]} minWidth={1100}>
          {data && data.proposals.length === 0 && <EmptyRow colSpan={7}>No proposals yet. Any admin action dialog can create one.</EmptyRow>}
          {data?.proposals.map((p) => (
            <tr key={p.id} className="align-top">
              <td>
                <p className="font-medium">{p.title}</p>
                {p.description && <p className="text-[11px] text-muted-foreground">{p.description}</p>}
                <dl className="mt-1">
                  <KV k="Target" v={<ExplorerLink value={p.target} />} />
                  {p.decoded && typeof p.decoded.functionName === "string" && <KV k="Function" v={<span className="mono">{p.decoded.functionName}</span>} />}
                  {p.decoded && typeof p.decoded.requiredRole === "string" && <KV k="Role" v={<span className="mono">{p.decoded.requiredRole}</span>} />}
                </dl>
              </td>
              <td className="mono">{p.kind}</td>
              <td>
                <StatusBadge status={p.status} />
              </td>
              <td className="text-muted-foreground">{timeAgo(p.createdAt)}</td>
              <td>
                <ExplorerLink value={p.createdBy} />
              </td>
              <td>
                <button type="button" onClick={() => copy(p.id, p.calldata)} className="flex items-center gap-1 text-muted-foreground hover:text-foreground">
                  {copied === p.id ? <Check className="size-3" /> : <Copy className="size-3" />} {p.calldata.slice(0, 10)}… ({(p.calldata.length - 2) / 2} bytes)
                </button>
              </td>
              <td>
                {p.txHash ? (
                  <ExplorerLink value={p.txHash} kind="tx" />
                ) : (
                  <div className="flex flex-col gap-1">
                    <Input value={hashes[p.id] ?? ""} onChange={(e) => setHashes({ ...hashes, [p.id]: e.target.value })} placeholder="Executed tx hash 0x…" className="h-7 w-56 mono text-[10px]" />
                    <div className="flex gap-1">
                      {p.status === "PENDING_SIGNATURES" && (
                        <Button size="xs" variant="ghost" onClick={() => update.mutate({ id: p.id, status: "QUEUED" })}>
                          Mark queued
                        </Button>
                      )}
                      <Button size="xs" variant="outline" disabled={!/^0x[0-9a-fA-F]{64}$/.test(hashes[p.id] ?? "")} onClick={() => update.mutate({ id: p.id, status: "EXECUTED", txHash: hashes[p.id] })}>
                        Mark executed
                      </Button>
                      {p.status !== "CANCELLED" && (
                        <Button size="xs" variant="ghost" onClick={() => update.mutate({ id: p.id, status: "CANCELLED" })}>
                          Cancel
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </AdminTable>
      </Panel>
      <Panel title="Governance model">
        <dl>
          <KV k="Super admin (DEFAULT_ADMIN_ROLE)" v="TimelockController proposed by the Safe · contract wiring, deprecations, oracle changes, launch config" />
          <KV k="FEE_MANAGER_ROLE" v="Timelocked multisig · fee changes within contract caps" />
          <KV k="TREASURY_MANAGER_ROLE" v="Safe multisig · treasury withdrawals of protocol-owned funds" />
          <KV k="EMERGENCY_ROLE" v="Safe multisig, no timelock · pause launches / trading / registry / markets / assets" />
          <KV k="ASSET_MANAGER_ROLE / RISK_MANAGER_ROLE" v="Operational signers · add / approve / pause assets and markets" />
          <KV k="Never" v="Server keys, frontend keys or any single developer wallet controlling treasury, ownership, upgrades or fees" />
        </dl>
      </Panel>
    </div>
  );
}
