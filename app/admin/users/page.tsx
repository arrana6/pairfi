"use client";

import { useState } from "react";
import { useAdminMutation, useAdminQuery } from "@/hooks/use-admin";
import { AdminTable, EmptyRow, PageHeader, Panel } from "@/components/admin/admin-ui";
import { ExplorerLink } from "@/components/explorer-link";
import { Pill } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { timeAgo } from "@/lib/format";

const MATRIX: [string, string][] = [
  ["Fee change", "FEE_MANAGER_ROLE on-chain (policy: SUPER_ADMIN via multisig + timelock)"],
  ["Add asset", "ASSET_MANAGER_ROLE; approval by RISK_MANAGER_ROLE"],
  ["Pause market / asset", "RISK_MANAGER_ROLE or EMERGENCY_ROLE"],
  ["Treasury withdrawal", "TREASURY_MANAGER_ROLE (multisig)"],
  ["Deprecate / oracle change / launch config", "DEFAULT_ADMIN_ROLE (multisig + timelock)"],
  ["Global pause", "EMERGENCY_ROLE (multisig)"],
  ["Hide / flag market, narratives", "RISK_MANAGER_ROLE or OPERATIONS_ROLE on-chain (metadata action)"],
  ["Admin label management", "DEFAULT_ADMIN_ROLE on-chain"],
];

type User = { wallet: string; label: string | null; roles: string[]; active: boolean; createdAt: string | null; _count: { actions: number; sessions: number } };

export default function AdminUsers() {
  const { data } = useAdminQuery<{ users: User[] }>("users", "/api/admin/users");
  const save = useAdminMutation<{ wallet: string; label?: string; }>("/api/admin/users", "POST");
  const [form, setForm] = useState({ wallet: "", label: "" });

  return (
    <div className="space-y-5">
      <PageHeader title="Users & roles" description="Wallet signatures establish identity. Current ProtocolAccessManager roles on chain 46630 authorize access and actions. Database labels are supplemental." />
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <Panel title="Admin users">
          <AdminTable columns={["Wallet", "Label", "On-chain permissions", "Authorized", "Actions", "Added"]} minWidth={800}>
            {data && data.users.length === 0 && <EmptyRow colSpan={6}>No admin users.</EmptyRow>}
            {data?.users.map((u) => (
              <tr key={u.wallet}>
                <td>
                  <ExplorerLink value={u.wallet} />
                </td>
                <td>{u.label ?? "—"}</td>
                <td>
                  <div className="flex flex-wrap gap-1">
                    {u.roles.map((r) => (
                      <Pill key={r} tone={r === "SUPER_ADMIN" ? "violet" : "neutral"}>
                        {r}
                      </Pill>
                    ))}
                  </div>
                </td>
                <td>{u.active ? <Pill tone="green">active</Pill> : <Pill tone="red">disabled</Pill>}</td>
                <td className="tabular">{u._count.actions}</td>
                <td className="text-muted-foreground">{u.createdAt ? timeAgo(u.createdAt) : "No profile needed"}</td>

              </tr>
            ))}
          </AdminTable>
        </Panel>
        <Panel title="Add or update label">
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">Wallet</Label>
              <Input value={form.wallet} onChange={(e) => setForm({ ...form, wallet: e.target.value })} placeholder="0x…" className="mono" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Label</Label>
              <Input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="Ops lead" />
            </div>
            <Button size="sm" onClick={() => save.mutate({ wallet: form.wallet, label: form.label })} disabled={!/^0x[0-9a-fA-F]{40}$/.test(form.wallet) || save.isPending}>
              Save label
            </Button>
            {save.isError && <p className="text-xs text-rose-300">{save.error.message}</p>}
            <p className="text-[11px] text-muted-foreground">Saving a label does not grant access or change roles. Permissions are read from the existing 46630 contracts.</p>
          </div>
        </Panel>
      </div>
      <Panel title="Permission matrix">
        <AdminTable columns={["Action", "Requirement"]} minWidth={500}>
          {MATRIX.map(([a, r]) => (
            <tr key={a}>
              <td className="font-medium">{a}</td>
              <td className="text-muted-foreground">{r}</td>
            </tr>
          ))}
        </AdminTable>
      </Panel>
    </div>
  );
}
