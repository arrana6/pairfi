"use client";

import { useState } from "react";
import { type Address, zeroAddress } from "viem";
import { useAdminQuery } from "@/hooks/use-admin";
import { TreasuryManagerAbi, BondingCurveAbi } from "@/lib/abis";
import { addresses } from "@/lib/chain/addresses";
import { AdminAction } from "@/components/admin/admin-action";
import { AdminTable, EmptyRow, Metric, PageHeader, Panel, KV } from "@/components/admin/admin-ui";
import { StatusBadge, Pill } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { TokenAvatar } from "@/components/token-avatar";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatTokenAmount, formatUsd, safeParseUnits, timeAgo } from "@/lib/format";

type Treasury = {
  treasury: string | undefined;
  balances: { token: string; symbol: string; decimals: number; balance: string; valueUsd: number }[];
  totalUsd: number;
  unswept: { pairId: string; curve: string; symbol: string; amount: string; valueUsd: number }[];
  unsweptUsd: number;
  feeEvents?: { id: string; pairId: string; market: string; asset: string; source: string; amount: string; txHash: string; timestamp: string }[];
  transactions: { id: string; kind: string; token: string; counterparty: string; amount: string; reason: string | null; by: string | null; txHash: string; timestamp: string }[];
  proposals: { id: string; title: string; status: string; createdAt: string; createdBy: string; txHash: string | null; decoded: Record<string, unknown> | null }[];
};

export default function AdminTreasury() {
  const { data, refetch } = useAdminQuery<Treasury>("treasury", "/api/admin/treasury");
  const [token, setToken] = useState<string>("");
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");

  const selected = data?.balances.find((b) => b.token === token);
  const raw = selected ? safeParseUnits(amount || "0", selected.decimals) : null;
  const valid = selected && raw !== null && raw > 0n && raw <= BigInt(selected.balance) && /^0x[0-9a-fA-F]{40}$/.test(recipient) && reason.trim().length >= 3;
  const isNative = token === zeroAddress;

  return (
    <div className="space-y-5">
      <PageHeader title="Treasury" description="Balances are read live from the TreasuryManager contract. Withdrawals require TREASURY_MANAGER_ROLE, held by the multisig. This server never holds keys.">
        {data?.treasury && (
          <span className="text-xs text-muted-foreground">
            Treasury <ExplorerLink value={data.treasury} />
          </span>
        )}
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Metric label="Treasury value" value={data && formatUsd(data.totalUsd)} />
        <Metric label="Unswept protocol fees" value={data && formatUsd(data.unsweptUsd)} sub="accrued in bonding curves" />
        <Metric label="Pending proposals" value={data?.proposals.filter((p) => p.status === "PENDING_SIGNATURES").length} />
        <Metric label="Transactions indexed" value={data?.transactions.length} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <Panel title="Balances">
          <AdminTable columns={["Asset", "Balance", "Value"]} minWidth={400}>
            {data?.balances.map((b) => (
              <tr key={b.token}>
                <td>
                  <span className="flex items-center gap-2">
                    <TokenAvatar symbol={b.symbol} size={18} /> {b.symbol}
                    {b.token === zeroAddress && <Pill tone="neutral">native</Pill>}
                  </span>
                </td>
                <td className="tabular">{formatTokenAmount(b.balance, b.decimals, 6)}</td>
                <td className="tabular">{b.token === zeroAddress ? "—" : formatUsd(b.valueUsd)}</td>
              </tr>
            ))}
            {data && data.balances.length === 0 && <EmptyRow colSpan={3}>Treasury address not configured.</EmptyRow>}
          </AdminTable>
          {data && data.feeEvents && data.feeEvents.length > 0 && (
            <div className="mt-4">
              <p className="mb-2 text-xs font-medium">Indexed protocol fee sources (not a substitute for live balances)</p>
              <AdminTable columns={["When", "Source", "Market", "Amount", "Tx"]} minWidth={640}>
                {data.feeEvents.map((e) => (
                  <tr key={e.id}>
                    <td className="text-muted-foreground">{timeAgo(e.timestamp)}</td>
                    <td className="mono">{e.source}</td>
                    <td>{e.market}</td>
                    <td className="tabular">{e.amount}</td>
                    <td>
                      <ExplorerLink value={e.txHash} kind="tx" />
                    </td>
                  </tr>
                ))}
              </AdminTable>
            </div>
          )}
          {data && data.unswept.length > 0 && (
            <div className="mt-4">
              <p className="mb-2 text-xs font-medium">Protocol fees accrued in curves (anyone can sweep to treasury)</p>
              <AdminTable columns={["Curve", "Amount", "Value", ""]} minWidth={500}>
                {data.unswept.map((u) => (
                  <tr key={u.curve}>
                    <td>
                      <ExplorerLink value={u.curve} />
                    </td>
                    <td className="tabular">
                      {formatTokenAmount(u.amount, data.balances.find((b) => b.symbol === u.symbol)?.decimals ?? 18, 6)} {u.symbol}
                    </td>
                    <td className="tabular">{formatUsd(u.valueUsd)}</td>
                    <td>
                      <AdminAction
                        spec={{
                          title: `Sweep protocol fees (${u.symbol})`,
                          description: "Permissionless: fees can only move to the treasury.",
                          auditAction: "TREASURY_SWEEP",
                          target: u.curve as Address,
                          targetLabel: "BondingCurve",
                          abi: BondingCurveAbi,
                          functionName: "sweepProtocolFees",
                          args: [],
                          requiredRole: "OPERATIONS_ROLE",
                          alternativeRoles: ["DEFAULT_ADMIN_ROLE", "TREASURY_MANAGER_ROLE", "RISK_MANAGER_ROLE", "ASSET_MANAGER_ROLE", "FEE_MANAGER_ROLE", "EMERGENCY_ROLE"],
                          auditTarget: u.pairId,
                          onSuccess: () => refetch(),
                        }}
                        size="xs"
                      >
                        Sweep
                      </AdminAction>
                    </td>
                  </tr>
                ))}
              </AdminTable>
            </div>
          )}
        </Panel>

        <Panel title="Create withdrawal" description="Recipient → asset → amount → reason → multisig proposal → approvals → execute.">
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">Asset</Label>
              <Select value={token} onValueChange={setToken}>
                <SelectTrigger>
                  <SelectValue placeholder="Select asset" />
                </SelectTrigger>
                <SelectContent>
                  {data?.balances.map((b) => (
                    <SelectItem key={b.token} value={b.token}>
                      {b.symbol} · {formatTokenAmount(b.balance, b.decimals, 4)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Recipient</Label>
              <Input value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="0x…" className="mono" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Amount</Label>
              <Input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" inputMode="decimal" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Reason</Label>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Audit retainer, grants, infra…" />
            </div>
            <dl>
              <KV k="Required role" v="TREASURY_MANAGER_ROLE (multisig)" />
            </dl>
            <AdminAction
              spec={{
                title: `Withdraw ${amount || "0"} ${selected?.symbol ?? ""}`,
                description: reason,
                auditAction: "TREASURY_WITHDRAWAL",
                target: addresses.treasury,
                targetLabel: "TreasuryManager",
                abi: TreasuryManagerAbi,
                functionName: isNative ? "withdrawNative" : "withdrawERC20",
                args: isNative ? [recipient as Address, raw ?? 0n, reason] : [(token || zeroAddress) as Address, recipient as Address, raw ?? 0n, reason],
                requiredRole: "TREASURY_MANAGER_ROLE",
                governance: "multisig",
                newValue: `${amount} ${selected?.symbol} → ${recipient}`,
                onSuccess: () => refetch(),
              }}
              disabled={!valid}
              variant="default"
            >
              Review withdrawal
            </AdminAction>
          </div>
        </Panel>
      </div>

      <Panel title="Withdrawal proposals">
        <AdminTable columns={["Title", "Status", "Created", "By", "Tx"]} minWidth={600}>
          {data && data.proposals.length === 0 && <EmptyRow colSpan={5}>No proposals.</EmptyRow>}
          {data?.proposals.map((p) => (
            <tr key={p.id}>
              <td>{p.title}</td>
              <td>
                <StatusBadge status={p.status} />
              </td>
              <td className="text-muted-foreground">{timeAgo(p.createdAt)}</td>
              <td>
                <ExplorerLink value={p.createdBy} />
              </td>
              <td>{p.txHash ? <ExplorerLink value={p.txHash} kind="tx" /> : "—"}</td>
            </tr>
          ))}
        </AdminTable>
      </Panel>

      <Panel title="Treasury transactions" description="Indexed from TreasuryDeposit / TreasuryWithdrawal events.">
        <AdminTable columns={["When", "Kind", "Token", "Counterparty", "Amount", "Reason", "By", "Tx"]} minWidth={900}>
          {data && data.transactions.length === 0 && <EmptyRow colSpan={8}>No treasury transactions indexed yet.</EmptyRow>}
          {data?.transactions.map((t) => (
            <tr key={t.id}>
              <td className="text-muted-foreground">{timeAgo(t.timestamp)}</td>
              <td>
                <Pill tone={t.kind === "DEPOSIT" ? "green" : "amber"}>{t.kind}</Pill>
              </td>
              <td>{t.token === zeroAddress ? "ETH" : <ExplorerLink value={t.token} kind="token" />}</td>
              <td>
                <ExplorerLink value={t.counterparty} />
              </td>
              <td className="tabular">{t.amount}</td>
              <td>{t.reason ?? "—"}</td>
              <td>{t.by ? <ExplorerLink value={t.by} /> : "—"}</td>
              <td>
                <ExplorerLink value={t.txHash} kind="tx" />
              </td>
            </tr>
          ))}
        </AdminTable>
      </Panel>
    </div>
  );
}
