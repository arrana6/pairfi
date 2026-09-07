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
import { cn } from "@/lib/utils";

const ROLES = ["SUPER_ADMIN", "OPERATIONS", "ASSET_MANAGER", "RISK_MANAGER", "TREASURY_MANAGER", "ANALYST", "SUPPORT"] as const;

const MATRIX: [string, string][] = [
  ["Fee change", "FEE_MANAGER_ROLE on-chain (policy: SUPER_ADMIN via multisig + timelock)"],
  ["Add asset", "ASSET_MANAGER_ROLE; approval by RISK_MANAGER_ROLE"],
  ["Pause market / asset", "RISK_MANAGER_ROLE or EMERGENCY_ROLE"],
  ["Treasury withdrawal", "TREASURY_MANAGER_ROLE (multisig)"],
  ["Deprecate / oracle change / launch config", "DEFAULT_ADMIN_ROLE (multisig + timelock)"],
  ["Global pause", "EMERGENCY_ROLE (multisig)"],
  ["Hide / flag market, narratives", "Portal: RISK_MANAGER or OPERATIONS (no on-chain effect)"],
  ["Portal user management", "Portal: SUPER_ADMIN"],
];

type User = { wallet: string; label: string | null; roles: string[]; active: boolean; createdAt: string; _count: { actions: number; sessions: number } };

export default function AdminUsers() {
  const { data } = useAdminQuery<{ users: User[] }>("users", "/api/admin/users");
  const save = useAdminMutation<{ wallet: string; label?: string; roles: string[]; active?: boolean }>("/api/admin/users", "POST");
  const [form, setForm] = useState({ wallet: "", label: "", roles: ["ANALYST"] as string[] });

  const toggleRole = (r: string) => setForm((f) => ({ ...f, roles: f.roles.includes(r) ? f.roles.filter((x) => x !== r) : [...f.roles, r] }));

  return (
    <div className="space-y-5">
      <PageHeader title="Users & roles" description="Portal roles gate what the admin UI shows. On-chain roles in ProtocolAccessManager gate what actually executes. All three layers (frontend, backend, contracts) must agree." />
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <Panel title="Admin users">
          <AdminTable columns={["Wallet", "Label", "Portal roles", "Active", "Actions", "Added", ""]} minWidth={800}>
            {data && data.users.length === 0 && <EmptyRow colSpan={7}>No admin users.</EmptyRow>}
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
                <td className="text-muted-foreground">{timeAgo(u.createdAt)}</td>
                <td>
                  <Button size="xs" variant="ghost" onClick={() => save.mutate({ wallet: u.wallet, label: u.label ?? undefined, roles: u.roles, active: !u.active })}>
                    {u.active ? "Disable" : "Enable"}
                  </Button>
                </td>
              </tr>
            ))}
          </AdminTable>
        </Panel>
        <Panel title="Add or update user">
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">Wallet</Label>
              <Input value={form.wallet} onChange={(e) => setForm({ ...form, wallet: e.target.value })} placeholder="0x…" className="mono" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Label</Label>
              <Input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="Ops lead" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Portal roles</Label>
              <div className="flex flex-wrap gap-1">
                {ROLES.map((r) => (
                  <button key={r} type="button" onClick={() => toggleRole(r)} className={cn("rounded border px-2 py-1 text-[11px]", form.roles.includes(r) ? "border-primary bg-primary/15" : "hover:bg-muted")}>
                    {r}
                  </button>
                ))}
              </div>
            </div>
            <Button size="sm" onClick={() => save.mutate({ wallet: form.wallet, label: form.label || undefined, roles: form.roles })} disabled={!/^0x[0-9a-fA-F]{40}$/.test(form.wallet) || form.roles.length === 0 || save.isPending}>
              Save user
            </Button>
            {save.isError && <p className="text-xs text-rose-300">{save.error.message}</p>}
            <p className="text-[11px] text-muted-foreground">Granting a portal role never grants an on-chain role. Use ProtocolAccessManager.grantRole from the super admin (timelocked multisig) for that.</p>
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
