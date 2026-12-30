"use client";

import { useMemo, useState } from "react";
import { keccak256, toBytes, zeroHash, type Address, type Hex } from "viem";
import { useReadContracts } from "wagmi";
import { ProtocolAccessManagerAbi } from "@/lib/abis";
import { addresses } from "@/lib/chain/addresses";
import { useAdminSession } from "@/hooks/use-admin";
import { AdminAction } from "@/components/admin/admin-action";
import { AdminTable, EmptyRow, PageHeader, Panel } from "@/components/admin/admin-ui";
import { ExplorerLink } from "@/components/explorer-link";
import { Pill } from "@/components/status-badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const ROLE_DEFS = [
  { key: "DEFAULT_ADMIN_ROLE", label: "Super Admin", id: zeroHash },
  { key: "TREASURY_MANAGER_ROLE", label: "Treasury Admin", id: keccak256(toBytes("TREASURY_MANAGER_ROLE")) },
  { key: "EMERGENCY_ROLE", label: "Emergency Admin", id: keccak256(toBytes("EMERGENCY_ROLE")) },
  { key: "ASSET_MANAGER_ROLE", label: "Asset / Registry Admin", id: keccak256(toBytes("ASSET_MANAGER_ROLE")) },
  { key: "RISK_MANAGER_ROLE", label: "Risk Admin", id: keccak256(toBytes("RISK_MANAGER_ROLE")) },
  { key: "FEE_MANAGER_ROLE", label: "Fee / Protocol Config Admin", id: keccak256(toBytes("FEE_MANAGER_ROLE")) },
  { key: "OPERATIONS_ROLE", label: "Operations", id: keccak256(toBytes("OPERATIONS_ROLE")) },
] as const;

type RoleKey = (typeof ROLE_DEFS)[number]["key"];

export default function AdminRoles() {
  const { me } = useAdminSession();
  const isSuper = Boolean(me?.onChainRoles?.DEFAULT_ADMIN_ROLE);
  const [wallet, setWallet] = useState("");
  const [role, setRole] = useState<RoleKey>("TREASURY_MANAGER_ROLE");
  const access = addresses.accessManager as Address;

  const countReads = useReadContracts({
    contracts: ROLE_DEFS.map((r) => ({
      address: access,
      abi: ProtocolAccessManagerAbi,
      functionName: "getRoleMemberCount" as const,
      args: [r.id] as const,
    })),
    query: { refetchInterval: 15_000 },
  });

  const memberArgs = useMemo(() => {
    const args: { role: (typeof ROLE_DEFS)[number]; index: bigint }[] = [];
    ROLE_DEFS.forEach((r, i) => {
      const n = Number(countReads.data?.[i]?.result ?? 0n);
      for (let idx = 0; idx < n; idx++) args.push({ role: r, index: BigInt(idx) });
    });
    return args;
  }, [countReads.data]);

  const memberReads = useReadContracts({
    contracts: memberArgs.map((a) => ({
      address: access,
      abi: ProtocolAccessManagerAbi,
      functionName: "getRoleMember" as const,
      args: [a.role.id, a.index] as const,
    })),
    query: { enabled: memberArgs.length > 0 },
  });

  const rows = memberArgs.map((a, i) => ({
    wallet: (memberReads.data?.[i]?.result as Address | undefined) ?? null,
    role: a.role,
  }));

  const selected = ROLE_DEFS.find((r) => r.key === role)!;
  const validWallet = /^0x[0-9a-fA-F]{40}$/.test(wallet);

  return (
    <div className="space-y-5">
      <PageHeader
        title="On-chain roles"
        description="DEXOMO administrators are wallet addresses with ProtocolAccessManager roles. The number of admin wallets is not fixed. Contracts remain the authority — this UI only submits grantRole / revokeRole."
      />
      {!isSuper && (
        <p className="rounded border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          Grant and revoke require Super Admin (DEFAULT_ADMIN_ROLE). Other roles can view the live roster.
        </p>
      )}
      <Panel title="Current assignments">
        <AdminTable columns={["Wallet", "Role", "Status"]} minWidth={640}>
          {rows.length === 0 && <EmptyRow colSpan={3}>No members indexed from chain yet.</EmptyRow>}
          {rows.map((r, i) => (
            <tr key={`${r.role.key}-${r.wallet ?? i}`}>
              <td>{r.wallet ? <ExplorerLink value={r.wallet} /> : "…"}</td>
              <td>
                <Pill tone={r.role.key === "DEFAULT_ADMIN_ROLE" ? "violet" : "neutral"}>{r.role.label}</Pill>
              </td>
              <td>
                {r.wallet && isSuper ? (
                  <AdminAction
                    spec={{
                      title: `Revoke ${r.role.label}`,
                      auditAction: "ROLE_REVOKE",
                      target: access,
                      targetLabel: "ProtocolAccessManager",
                      abi: ProtocolAccessManagerAbi,
                      functionName: "revokeRole",
                      args: [r.role.id, r.wallet],
                      requiredRole: "DEFAULT_ADMIN_ROLE",
                      governance: "direct",
                      oldValue: r.wallet,
                      newValue: "revoked",
                      onSuccess: () => {
                        countReads.refetch();
                        memberReads.refetch();
                      },
                    }}
                    size="xs"
                    variant="destructive"
                  >
                    Revoke
                  </AdminAction>
                ) : (
                  <span className="text-muted-foreground">active</span>
                )}
              </td>
            </tr>
          ))}
        </AdminTable>
      </Panel>
      {isSuper && (
      <Panel title="Grant role">
        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-1">
            <Label className="text-xs">Wallet</Label>
            <Input value={wallet} onChange={(e) => setWallet(e.target.value)} placeholder="0x…" className="mono" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Role</Label>
            <select className="h-9 w-full rounded-md border bg-transparent px-2 text-sm" value={role} onChange={(e) => setRole(e.target.value as RoleKey)}>
              {ROLE_DEFS.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="mt-3">
          <AdminAction
            spec={{
              title: `Grant ${selected.label}`,
              auditAction: "ROLE_GRANT",
              target: access,
              targetLabel: "ProtocolAccessManager",
              abi: ProtocolAccessManagerAbi,
              functionName: "grantRole",
              args: [selected.id as Hex, wallet as Address],
              requiredRole: "DEFAULT_ADMIN_ROLE",
              governance: "direct",
              newValue: `${selected.key} → ${wallet}`,
              onSuccess: () => {
                countReads.refetch();
                memberReads.refetch();
              },
            }}
            disabled={!validWallet}
            variant="default"
          >
            Grant role
          </AdminAction>
        </div>
        <p className="mt-3 text-[11px] text-muted-foreground">
          Recommended mainnet: Super Admin and Treasury Admin as separate multisigs; Emergency Admin as a distinct guarded wallet. Testnet may use separate EOAs. Never store keys in the repo.
        </p>
      </Panel>
      )}
    </div>
  );
}
