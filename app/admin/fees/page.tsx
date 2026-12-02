"use client";

import { useState } from "react";
import { formatUnits, parseEther } from "viem";
import { useAdminQuery } from "@/hooks/use-admin";
import { FeeManagerAbi } from "@/lib/abis";
import { addresses } from "@/lib/chain/addresses";
import { AdminAction } from "@/components/admin/admin-action";
import { AdminTable, EmptyRow, KV, Metric, PageHeader, Panel } from "@/components/admin/admin-ui";
import { StatusBadge } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatBps, timeAgo } from "@/lib/format";

type Fees = {
  onChain: {
    creatorFeeBps: number;
    protocolFeeBps: number;
    launchFee: string;
    secondaryPairActivationFeeUsd: string;
    maxTradingFeeBps: number;
    maxLaunchFee: string;
    maxSecondaryActivationUsd: string;
  } | null;
  indexed: { creatorFeeBps: number; protocolFeeBps: number; launchFee: string } | null;
  history: { id: string; feeType: string; previous: string; current: string; changedBy: string; txHash: string; timestamp: string }[];
  proposals: { id: string; title: string; status: string; createdAt: string; createdBy: string; txHash: string | null }[];
  feeManager: string;
};

export default function AdminFees() {
  const { data, refetch } = useAdminQuery<Fees>("fees", "/api/admin/fees");
  const oc = data?.onChain;
  const [creator, setCreator] = useState<string>("");
  const [protocol, setProtocol] = useState<string>("");
  const [launchFee, setLaunchFee] = useState<string>("");
  const [activationUsd, setActivationUsd] = useState<string>("");

  const c = creator === "" ? oc?.creatorFeeBps ?? 0 : Number(creator);
  const p = protocol === "" ? oc?.protocolFeeBps ?? 0 : Number(protocol);
  const total = c + p;
  const max = oc?.maxTradingFeeBps ?? 300;
  const tradingValid = Number.isInteger(c) && Number.isInteger(p) && c >= 0 && p >= 0 && total <= max;
  const launchWei = (() => {
    try {
      return launchFee === "" ? BigInt(oc?.launchFee ?? "0") : parseEther(launchFee);
    } catch {
      return null;
    }
  })();
  const launchValid = launchWei !== null && oc !== null && oc !== undefined && launchWei <= BigInt(oc.maxLaunchFee);
  const activationWei = (() => {
    try {
      return activationUsd === "" ? BigInt(oc?.secondaryPairActivationFeeUsd ?? "0") : parseEther(activationUsd);
    } catch {
      return null;
    }
  })();
  const activationValid =
    activationWei !== null && oc !== null && oc !== undefined && oc.maxSecondaryActivationUsd !== "0" && activationWei <= BigInt(oc.maxSecondaryActivationUsd);

  return (
    <div className="space-y-5">
      <PageHeader title="Fees" description="Curve trading and launch fees are protocol-controlled. Legacy V2 pool fees are Uniswap's. V4 pool fees stay in-pool — collection and autocompound are not implemented. Graduation principal cannot be withdrawn." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Metric label="Trading fee (curve)" value={oc && formatBps(oc.creatorFeeBps + oc.protocolFeeBps)} sub={`cap ${oc ? formatBps(oc.maxTradingFeeBps) : "—"}`} />
        <Metric label="Creator share" value={oc && formatBps(oc.creatorFeeBps)} />
        <Metric label="Protocol share" value={oc && formatBps(oc.protocolFeeBps)} />
        <Metric label="Legacy V2 LP fee" value="0.30%" sub="Uniswap V2 only · not protocol-controlled" />
        <Metric label="Launch fee" value={oc && `${formatUnits(BigInt(oc.launchFee), 18)} ETH`} sub={`cap ${oc ? formatUnits(BigInt(oc.maxLaunchFee), 18) : "—"} ETH · policy FREE`} />
        <Metric
          label="Secondary activation"
          value={oc && `${formatUnits(BigInt(oc.secondaryPairActivationFeeUsd || "0"), 18)} USD`}
          sub={oc?.maxSecondaryActivationUsd && oc.maxSecondaryActivationUsd !== "0" ? `cap ${formatUnits(BigInt(oc.maxSecondaryActivationUsd), 18)} USD` : "not on this deployment"}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Edit trading fee" description="Contract enforces MAX_TRADING_FEE_BPS; the GUI validates the same bound.">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Creator fee (bps)</Label>
              <Input inputMode="numeric" value={creator} onChange={(e) => setCreator(e.target.value)} placeholder={String(oc?.creatorFeeBps ?? "")} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Protocol fee (bps)</Label>
              <Input inputMode="numeric" value={protocol} onChange={(e) => setProtocol(e.target.value)} placeholder={String(oc?.protocolFeeBps ?? "")} />
            </div>
          </div>
          <dl className="mt-3">
            <KV k="Current" v={oc ? `${formatBps(oc.creatorFeeBps)} creator + ${formatBps(oc.protocolFeeBps)} protocol = ${formatBps(oc.creatorFeeBps + oc.protocolFeeBps)}` : "—"} />
            <KV k="New" v={<span className={tradingValid ? "text-primary" : "text-rose-300"}>{`${formatBps(c)} + ${formatBps(p)} = ${formatBps(total)}`}</span>} />
            <KV k="Effective" v="Immediately on execution (or after timelock delay when queued)" />
          </dl>
          {!tradingValid && <p className="mt-2 text-xs text-rose-300">Total must be an integer between 0 and {max} bps.</p>}
          <div className="mt-3">
            <AdminAction
              spec={{
                title: "Change trading fee",
                description: "Applies to every bonding curve immediately.",
                auditAction: "FEE_TRADING_CHANGE",
                target: addresses.feeManager,
                targetLabel: "FeeManager",
                abi: FeeManagerAbi,
                functionName: "setTradingFee",
                args: [c, p],
                requiredRole: "FEE_MANAGER_ROLE",
                governance: "multisig+timelock",
                oldValue: oc ? `${oc.creatorFeeBps}/${oc.protocolFeeBps} bps` : undefined,
                newValue: `${c}/${p} bps`,
                onSuccess: () => refetch(),
              }}
              disabled={!tradingValid || (c === oc?.creatorFeeBps && p === oc?.protocolFeeBps)}
              variant="default"
            >
              Review fee change
            </AdminAction>
          </div>
        </Panel>

        <Panel title="Edit launch fee" description="Native token fee paid to the treasury on every launch.">
          <div className="space-y-1">
            <Label className="text-xs">Launch fee (ETH)</Label>
            <Input value={launchFee} onChange={(e) => setLaunchFee(e.target.value)} placeholder={oc ? formatUnits(BigInt(oc.launchFee), 18) : ""} />
          </div>
          <dl className="mt-3">
            <KV k="Current" v={oc ? `${formatUnits(BigInt(oc.launchFee), 18)} ETH` : "—"} />
            <KV k="New" v={launchWei !== null ? `${formatUnits(launchWei, 18)} ETH` : "invalid"} />
          </dl>
          {!launchValid && <p className="mt-2 text-xs text-rose-300">Must be ≤ {oc ? formatUnits(BigInt(oc.maxLaunchFee), 18) : "—"} ETH.</p>}
          <div className="mt-3">
            <AdminAction
              spec={{
                title: "Change launch fee",
                auditAction: "FEE_LAUNCH_CHANGE",
                target: addresses.feeManager,
                targetLabel: "FeeManager",
                abi: FeeManagerAbi,
                functionName: "setLaunchFee",
                args: [launchWei ?? 0n],
                requiredRole: "FEE_MANAGER_ROLE",
                governance: "multisig+timelock",
                oldValue: oc ? `${formatUnits(BigInt(oc.launchFee), 18)} ETH` : undefined,
                newValue: launchWei !== null ? `${formatUnits(launchWei, 18)} ETH` : undefined,
                onSuccess: () => refetch(),
              }}
              disabled={!launchValid || launchFee === ""}
              variant="default"
            >
              Review launch fee change
            </AdminAction>
          </div>
        </Panel>
      </div>

      <Panel title="Secondary pair activation fee" description="USD-denominated (1e18 = $1), converted to the selected quote asset at activation. 100% goes to the DEXOMO treasury contract. First / primary pair remains free.">
        <div className="space-y-1">
          <Label className="text-xs">Activation fee (USD)</Label>
          <Input value={activationUsd} onChange={(e) => setActivationUsd(e.target.value)} placeholder={oc ? formatUnits(BigInt(oc.secondaryPairActivationFeeUsd || "0"), 18) : ""} />
        </div>
        <dl className="mt-3">
          <KV k="Current" v={oc ? `${formatUnits(BigInt(oc.secondaryPairActivationFeeUsd || "0"), 18)} USD` : "—"} />
          <KV k="New" v={activationWei !== null ? `${formatUnits(activationWei, 18)} USD` : "invalid"} />
          <KV k="Cap" v={oc?.maxSecondaryActivationUsd && oc.maxSecondaryActivationUsd !== "0" ? `${formatUnits(BigInt(oc.maxSecondaryActivationUsd), 18)} USD` : "function not on deployed FeeManager"} />
        </dl>
        <div className="mt-3">
          <AdminAction
            spec={{
              title: "Change secondary activation fee",
              auditAction: "FEE_SECONDARY_ACTIVATION_CHANGE",
              target: addresses.feeManager,
              targetLabel: "FeeManager",
              abi: FeeManagerAbi,
              functionName: "setSecondaryPairActivationFeeUsd",
              args: [activationWei ?? 0n],
              requiredRole: "FEE_MANAGER_ROLE",
              governance: "multisig+timelock",
              oldValue: oc ? `${formatUnits(BigInt(oc.secondaryPairActivationFeeUsd || "0"), 18)} USD` : undefined,
              newValue: activationWei !== null ? `${formatUnits(activationWei, 18)} USD` : undefined,
              onSuccess: () => refetch(),
            }}
            disabled={!activationValid || activationUsd === ""}
            variant="default"
          >
            Review activation fee
          </AdminAction>
        </div>
      </Panel>

      <Panel title="Fee change history" description="Indexed from FeeChanged events — the authoritative record.">
        <AdminTable columns={["When", "Fee", "Previous", "New", "By", "Transaction"]} minWidth={700}>
          {data && data.history.length === 0 && <EmptyRow colSpan={6}>No fee changes yet.</EmptyRow>}
          {data?.history.map((h) => (
            <tr key={h.id}>
              <td className="text-muted-foreground">{timeAgo(h.timestamp)}</td>
              <td className="mono">{h.feeType}</td>
              <td className="tabular">{fmtFee(h.feeType, h.previous)}</td>
              <td className="tabular">{fmtFee(h.feeType, h.current)}</td>
              <td>
                <ExplorerLink value={h.changedBy} />
              </td>
              <td>
                <ExplorerLink value={h.txHash} kind="tx" />
              </td>
            </tr>
          ))}
        </AdminTable>
      </Panel>

      <Panel title="Fee proposals" description="Prepared calldata awaiting multisig signatures.">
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
    </div>
  );
}

function fmtFee(type: string, v: string) {
  if (type === "LAUNCH_FEE") return `${formatUnits(BigInt(v), 18)} ETH`;
  if (type === "SECONDARY_PAIR_ACTIVATION_FEE_USD") return `${formatUnits(BigInt(v), 18)} USD`;
  return formatBps(Number(v));
}
