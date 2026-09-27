"use client";

import { useState } from "react";
import { encodeFunctionData, type Abi, type Address } from "viem";
import { ShieldAlert, Copy, Check } from "lucide-react";
import { useTransaction } from "@/hooks/use-transaction";
import { useAdminSession, logAdminAction } from "@/hooks/use-admin";
import { api } from "@/hooks/use-api";
import { Button, type buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { TransactionStatus } from "@/components/transaction-status";
import { Pill } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import type { VariantProps } from "class-variance-authority";

export type AdminActionSpec = {
  /** Human title shown in the dialog and audit log, e.g. "Pause market" */
  title: string;
  description?: string;
  /** Audit-log action key */
  auditAction: string;
  target: Address;
  targetLabel: string;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
  value?: bigint;
  /** ProtocolAccessManager role required by the contract */
  requiredRole: "DEFAULT_ADMIN_ROLE" | "ASSET_MANAGER_ROLE" | "RISK_MANAGER_ROLE" | "FEE_MANAGER_ROLE" | "TREASURY_MANAGER_ROLE" | "EMERGENCY_ROLE" | "OPERATIONS_ROLE";
  /** Extra roles that also satisfy the contract check */
  alternativeRoles?: AdminActionSpec["requiredRole"][];
  /** Whether governance policy expects this to go through multisig + (optional) timelock */
  governance?: "direct" | "multisig" | "multisig+timelock";
  oldValue?: string;
  newValue?: string;
  auditTarget?: string;
  onSuccess?: (txHash: string) => unknown;
};

/**
 * Every privileged on-chain action funnels through this dialog:
 *   GUI → permission check → decoded transaction → (execute with wallet | create multisig proposal) → audit log.
 * The contract remains the final authority; this only makes the required role visible before signing.
 */
export function AdminAction({
  spec,
  children,
  variant = "outline",
  size = "sm",
  disabled,
}: {
  spec: AdminActionSpec;
  children: React.ReactNode;
  variant?: VariantProps<typeof buttonVariants>["variant"];
  size?: VariantProps<typeof buttonVariants>["size"];
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [proposalId, setProposalId] = useState<string | null>(null);
  const { me, mutationsAllowed } = useAdminSession();
  const tx = useTransaction();

  const roles = me?.onChainRoles ?? {};
  const holds = roles[spec.requiredRole] || (spec.alternativeRoles ?? []).some((r) => roles[r]);
  const calldata = safeEncode(spec);
  const governance = spec.governance ?? "direct";
  const dialogOpen = open && mutationsAllowed;

  const execute = async () => {
    if (!mutationsAllowed || !holds) return;
    const hash = await tx.run(
      [{ label: spec.title, address: spec.target, abi: spec.abi, functionName: spec.functionName, args: spec.args, value: spec.value }] as never,
      async (h) => {
        await logAdminAction({ action: spec.auditAction, target: spec.auditTarget ?? spec.target, oldValue: spec.oldValue, newValue: spec.newValue, txHash: h });
        await spec.onSuccess?.(h);
      },
    );
    return hash;
  };

  const propose = async () => {
    if (!mutationsAllowed) return;
    const res = await api<{ proposal: { id: string } }>("/api/admin/proposals", {
      method: "POST",
      body: JSON.stringify({
        kind: spec.auditAction,
        title: spec.title,
        description: spec.description,
        target: spec.target,
        calldata,
        value: (spec.value ?? 0n).toString(),
        decoded: { functionName: spec.functionName, args: spec.args.map((a) => (typeof a === "bigint" ? a.toString() : a)), requiredRole: spec.requiredRole, oldValue: spec.oldValue, newValue: spec.newValue },
      }),
    });
    setProposalId(res.proposal.id);
  };

  const copy = async () => {
    await navigator.clipboard.writeText(calldata);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <Dialog
      open={dialogOpen}
      onOpenChange={(o) => {
        if (!mutationsAllowed) return;
        setOpen(o);
        if (!o) {
          tx.reset();
          setProposalId(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant={variant} size={size} disabled={disabled || !mutationsAllowed}>
          {children}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{spec.title}</DialogTitle>
          {spec.description && <DialogDescription>{spec.description}</DialogDescription>}
        </DialogHeader>

        <div className="space-y-3 text-xs">
          <div className="rounded-md border bg-white/[0.02] p-3">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Decoded transaction</p>
            <dl className="mt-2 space-y-1">
              <Row k="Contract" v={<span className="flex items-center gap-2">{spec.targetLabel} <ExplorerLink value={spec.target} /></span>} />
              <Row k="Function" v={<span className="mono">{spec.functionName}({spec.args.map(fmtArg).join(", ")})</span>} />
              {spec.value !== undefined && spec.value > 0n && <Row k="Value" v={`${spec.value.toString()} wei`} />}
              {spec.oldValue !== undefined && <Row k="Current" v={spec.oldValue} />}
              {spec.newValue !== undefined && <Row k="New" v={<span className="text-primary">{spec.newValue}</span>} />}
              <Row
                k="Required role"
                v={
                  <span className="flex items-center gap-2">
                    <span className="mono">{spec.requiredRole}</span>
                    {holds ? <Pill tone="green">held by your wallet</Pill> : <Pill tone="red">not held</Pill>}
                  </span>
                }
              />
              <Row k="Governance" v={governance === "direct" ? "Direct execution permitted" : governance === "multisig" ? "Policy: multisig approval" : "Policy: multisig + timelock"} />
            </dl>
          </div>

          <div className="rounded-md border bg-white/[0.02] p-3">
            <div className="flex items-center justify-between">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Calldata (for Safe / timelock)</p>
              <button type="button" onClick={copy} className="flex items-center gap-1 text-muted-foreground hover:text-foreground">
                {copied ? <Check className="size-3" /> : <Copy className="size-3" />} copy
              </button>
            </div>
            <p className="mono mt-1 break-all text-[10px] leading-relaxed text-muted-foreground">{calldata}</p>
          </div>

          {!holds && (
            <p className="flex items-start gap-2 rounded border border-amber-500/30 bg-amber-500/10 p-2 text-amber-200">
              <ShieldAlert className="mt-0.5 size-3.5 shrink-0" /> Your wallet does not hold {spec.requiredRole}. Executing directly will revert on-chain. Create a proposal so the role holder (Safe multisig / timelock) can execute it.
            </p>
          )}

          <TransactionStatus state={tx.state} onDismiss={tx.reset} />
          {proposalId && (
            <p className="rounded border border-emerald-500/30 bg-emerald-500/10 p-2 text-emerald-200">
              Proposal created (<span className="mono">{proposalId.slice(0, 8)}</span>). Track it under Governance; signers execute it from the multisig.
            </p>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" size="sm" onClick={propose} disabled={Boolean(proposalId) || !mutationsAllowed}>
            Create multisig proposal
          </Button>
          <Button size="sm" onClick={execute} disabled={tx.busy || tx.state.stage === "confirmed" || !mutationsAllowed || !holds} variant={holds ? "default" : "secondary"}>
            {tx.busy ? "Confirm in wallet…" : tx.state.stage === "confirmed" ? "Executed" : "Execute with wallet"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function safeEncode(spec: AdminActionSpec): string {
  try {
    return encodeFunctionData({ abi: spec.abi, functionName: spec.functionName, args: spec.args } as never);
  } catch {
    return "0x";
  }
}

function fmtArg(a: unknown): string {
  if (typeof a === "bigint") return a.toString();
  if (typeof a === "string") return a.length > 20 ? `${a.slice(0, 8)}…${a.slice(-4)}` : JSON.stringify(a);
  if (typeof a === "boolean" || typeof a === "number") return String(a);
  return JSON.stringify(a, (_, v) => (typeof v === "bigint" ? v.toString() : v));
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{k}</dt>
      <dd className="text-right">{v}</dd>
    </div>
  );
}
