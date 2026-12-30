"use client";

import { useState } from "react";
import type { Address } from "viem";
import { zeroAddress } from "viem";
import { useAdminQuery } from "@/hooks/use-admin";
import { api } from "@/hooks/use-api";
import type { Asset } from "@/lib/api/types";
import { AssetRegistryAbi } from "@/lib/abis";
import { addresses } from "@/lib/chain/addresses";
import { AdminAction } from "@/components/admin/admin-action";
import { AdminTable, EmptyRow, PageHeader, Panel, KV } from "@/components/admin/admin-ui";
import { StatusBadge, assetTypeLabel, Pill } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

const TYPES = ["CRYPTO", "STABLECOIN", "STOCK_TOKEN", "ETF", "COMMODITY", "RWA", "FAN_TOKEN", "OTHER"];
const VERIFICATION = ["EXPERIMENTAL", "COMMUNITY", "VERIFIED"];

type AdminAsset = Asset & { openAlerts: number };
type LaunchedToken = {
  address: string;
  name: string;
  symbol: string;
  creator: string;
  createdAt: string;
  marketCount: number;
  logoUrl: string | null;
};

export default function AdminAssets() {
  const { data, isLoading, refetch } = useAdminQuery<{ assets: AdminAsset[]; launchedTokens?: LaunchedToken[] }>("assets", "/api/admin/assets");
  return (
    <div>
      <PageHeader title="Quote assets" description="Lifecycle: add (ASSET_MANAGER) → PENDING → approve (RISK_MANAGER) → ACTIVE. Pause/unpause by RISK_MANAGER; deprecate and oracle changes by the timelocked super admin.">
        <AddAssetDialog onDone={() => refetch()} />
      </PageHeader>
      <Panel title="Launched DEXOMO tokens" className="mb-5">
        <AdminTable columns={["Token", "Contract", "Creator", "Markets"]} minWidth={720}>
          {isLoading && <EmptyRow colSpan={4}>Loading…</EmptyRow>}
          {!isLoading && !(data?.launchedTokens?.length) && <EmptyRow colSpan={4}>No launched tokens indexed yet.</EmptyRow>}
          {data?.launchedTokens?.map((t) => (
            <tr key={t.address}>
              <td>
                <p className="font-medium">{t.symbol}</p>
                <p className="text-[10px] text-muted-foreground">{t.name}</p>
              </td>
              <td><ExplorerLink value={t.address} kind="token" /></td>
              <td><ExplorerLink value={t.creator} /></td>
              <td className="tabular">{t.marketCount}</td>
            </tr>
          ))}
        </AdminTable>
      </Panel>
      <AdminTable columns={["Asset", "Type", "Contract", "Oracle", "Status", "Verification", "Risk", "Markets", "Volume", "Actions"]} minWidth={1150}>
        {isLoading && <EmptyRow colSpan={10}>Loading…</EmptyRow>}
        {data?.assets.map((a) => (
          <tr key={a.address}>
            <td>
              <p className="font-medium">{a.symbol}</p>
              <p className="text-[10px] text-muted-foreground">{a.name}</p>
            </td>
            <td>{assetTypeLabel(a.type)}</td>
            <td>
              <ExplorerLink value={a.address} kind="token" />
              <span className="ml-1 text-[10px] text-muted-foreground">{a.decimals}d</span>
            </td>
            <td>
              {a.oracle ? (
                <span className="flex items-center gap-1">
                  <ExplorerLink value={a.oracle} /> <StatusBadge status={a.oracleStatus} />
                </span>
              ) : (
                <Pill tone="red">none</Pill>
              )}
              <p className="tabular text-[10px] text-muted-foreground">{formatUsd(a.priceUsd, false)}</p>
            </td>
            <td>
              <StatusBadge status={a.status} />
            </td>
            <td>
              <StatusBadge status={a.verificationLevel} />
            </td>
            <td>{a.openAlerts ? <Pill tone="amber">{a.openAlerts} alerts</Pill> : <Pill tone="green">clear</Pill>}</td>
            <td className="tabular">{a.marketCount}</td>
            <td className="tabular">{formatUsd(a.volumeTotalUsd)}</td>
            <td>
              <div className="flex flex-wrap gap-1">
                <AssetActions a={a} onDone={() => refetch()} />
              </div>
            </td>
          </tr>
        ))}
      </AdminTable>
    </div>
  );
}

function AssetActions({ a, onDone }: { a: AdminAsset; onDone: () => void }) {
  const token = a.address as Address;
  const [oracle, setOracle] = useState(a.oracle ?? "");
  return (
    <>
      {a.status === "PENDING" && (
        <AdminAction
          spec={{
            title: `Approve ${a.symbol}`,
            description: "Moves the asset from PENDING to ACTIVE so creators can launch markets against it. Four-eyes: adding and approving are separate roles.",
            auditAction: "ASSET_APPROVE",
            target: addresses.assetRegistry,
            targetLabel: "AssetRegistry",
            abi: AssetRegistryAbi,
            functionName: "approveAsset",
            args: [token],
            requiredRole: "RISK_MANAGER_ROLE",
            alternativeRoles: ["DEFAULT_ADMIN_ROLE"],
            governance: "multisig",
            auditTarget: a.address,
            oldValue: "PENDING",
            newValue: "ACTIVE",
            onSuccess: onDone,
          }}
          size="xs"
        >
          Approve
        </AdminAction>
      )}
      {a.status === "ACTIVE" && (
        <AdminAction
          spec={{
            title: `Pause ${a.symbol}`,
            description: "Blocks new launches and new curve buys using this asset. Existing holders can still sell. Graduated V2 and V4 pools remain on-chain.",
            auditAction: "ASSET_PAUSE",
            target: addresses.assetRegistry,
            targetLabel: "AssetRegistry",
            abi: AssetRegistryAbi,
            functionName: "pauseAsset",
            args: [token, "risk review"],
            requiredRole: "RISK_MANAGER_ROLE",
            alternativeRoles: ["EMERGENCY_ROLE"],
            auditTarget: a.address,
            oldValue: "ACTIVE",
            newValue: "PAUSED",
            onSuccess: onDone,
          }}
          size="xs"
          variant="destructive"
        >
          Pause
        </AdminAction>
      )}
      {a.status === "PAUSED" && (
        <AdminAction
          spec={{
            title: `Unpause ${a.symbol}`,
            auditAction: "ASSET_UNPAUSE",
            target: addresses.assetRegistry,
            targetLabel: "AssetRegistry",
            abi: AssetRegistryAbi,
            functionName: "unpauseAsset",
            args: [token],
            requiredRole: "RISK_MANAGER_ROLE",
            alternativeRoles: ["DEFAULT_ADMIN_ROLE"],
            auditTarget: a.address,
            oldValue: "PAUSED",
            newValue: "ACTIVE",
            onSuccess: onDone,
          }}
          size="xs"
        >
          Unpause
        </AdminAction>
      )}
      {a.status !== "DEPRECATED" && (
        <AdminAction
          spec={{
            title: `Deprecate ${a.symbol}`,
            description: "Permanent. No new markets can use this asset; existing markets keep operating.",
            auditAction: "ASSET_DEPRECATE",
            target: addresses.assetRegistry,
            targetLabel: "AssetRegistry",
            abi: AssetRegistryAbi,
            functionName: "deprecateAsset",
            args: [token, "deprecated by governance"],
            requiredRole: "DEFAULT_ADMIN_ROLE",
            governance: "multisig+timelock",
            auditTarget: a.address,
            oldValue: a.status,
            newValue: "DEPRECATED",
            onSuccess: onDone,
          }}
          size="xs"
          variant="ghost"
        >
          Deprecate
        </AdminAction>
      )}
      <Dialog>
        <DialogTrigger asChild>
          <Button size="xs" variant="ghost">
            Update oracle
          </Button>
        </DialogTrigger>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Update oracle for {a.symbol}</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">Oracle changes affect launch sizing and valuations. Policy: super admin via multisig + timelock.</p>
          <Input value={oracle} onChange={(e) => setOracle(e.target.value)} placeholder="0x… Chainlink aggregator" className="mono" />
          <AdminAction
            spec={{
              title: `Set oracle for ${a.symbol}`,
              auditAction: "ASSET_SET_ORACLE",
              target: addresses.assetRegistry,
              targetLabel: "AssetRegistry",
              abi: AssetRegistryAbi,
              functionName: "setOracle",
              args: [token, (oracle || zeroAddress) as Address],
              requiredRole: "DEFAULT_ADMIN_ROLE",
              governance: "multisig+timelock",
              auditTarget: a.address,
              oldValue: a.oracle ?? "none",
              newValue: oracle || "none",
              onSuccess: onDone,
            }}
            disabled={!/^0x[0-9a-fA-F]{40}$/.test(oracle) && oracle !== ""}
          >
            Review transaction
          </AdminAction>
        </DialogContent>
      </Dialog>
    </>
  );
}

type Check = { key: string; ok: boolean; detail: string };

function AddAssetDialog({ onDone }: { onDone: () => void }) {
  const [form, setForm] = useState({ contract: "", name: "", symbol: "", type: "CRYPTO", oracle: "", verification: "EXPERIMENTAL" });
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [validating, setValidating] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const validate = async () => {
    setValidating(true);
    try {
      const r = await api<{ symbol: string; name: string; decimals: number | null; checks: Check[]; canonicalNote: string }>("/api/admin/assets", { method: "POST", body: JSON.stringify({ contract: form.contract, oracle: form.oracle }) });
      setChecks(r.checks);
      setNote(r.canonicalNote);
      setForm((f) => ({ ...f, symbol: f.symbol || r.symbol, name: f.name || r.name }));
    } catch (e) {
      setChecks([{ key: "request", ok: false, detail: (e as Error).message }]);
    } finally {
      setValidating(false);
    }
  };
  const allOk = checks?.every((c) => c.ok) ?? false;
  const addr = /^0x[0-9a-fA-F]{40}$/.test(form.contract);

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm">Add asset</Button>
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Add quote asset</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 text-sm md:grid-cols-2">
          <Field label="Contract address">
            <Input value={form.contract} onChange={(e) => setForm({ ...form, contract: e.target.value })} placeholder="0x…" className="mono" />
          </Field>
          <Field label="Oracle (Chainlink aggregator)">
            <Input value={form.oracle} onChange={(e) => setForm({ ...form, oracle: e.target.value })} placeholder="0x…" className="mono" />
          </Field>
          <Field label="Symbol">
            <Input value={form.symbol} onChange={(e) => setForm({ ...form, symbol: e.target.value })} />
          </Field>
          <Field label="Name">
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Asset type">
            <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v })}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {assetTypeLabel(t)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Verification level">
            <Select value={form.verification} onValueChange={(v) => setForm({ ...form, verification: v })}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {VERIFICATION.map((t) => (
                  <SelectItem key={t} value={t}>
                    {t}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <Panel title="Backend validation" description="Contract exists · ERC-20 · decimals · oracle · chain · not already registered">
          {checks ? (
            <ul className="space-y-1 text-xs">
              {checks.map((c) => (
                <li key={c.key} className="flex items-start gap-2">
                  <span className={cn("mt-1 size-2 shrink-0 rounded-full", c.ok ? "bg-emerald-400" : "bg-rose-400")} />
                  <span>
                    <span className="font-medium uppercase">{c.key}</span> · {c.detail}
                  </span>
                </li>
              ))}
              {note && <li className="pt-1 text-amber-300">{note}</li>}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">Run validation before submitting.</p>
          )}
          <Button size="sm" variant="outline" className="mt-3" onClick={validate} disabled={!addr || validating}>
            {validating ? "Validating…" : "Validate"}
          </Button>
        </Panel>
        <div className="flex items-center justify-between">
          <dl className="text-[11px] text-muted-foreground">
            <KV k="Flow" v="Pending → risk review → approve → ACTIVE" />
          </dl>
          <AdminAction
            spec={{
              title: `Add asset ${form.symbol || form.contract}`,
              description: "Registers the asset as PENDING. A RISK_MANAGER must approve it before it becomes selectable.",
              auditAction: "ASSET_ADD",
              target: addresses.assetRegistry,
              targetLabel: "AssetRegistry",
              abi: AssetRegistryAbi,
              functionName: "addAsset",
              args: [form.contract as Address, TYPES.indexOf(form.type), form.symbol, form.name, (form.oracle || zeroAddress) as Address, VERIFICATION.indexOf(form.verification)],
              requiredRole: "ASSET_MANAGER_ROLE",
              governance: "multisig",
              auditTarget: form.contract.toLowerCase(),
              newValue: `${form.symbol} (${form.type}) PENDING`,
              onSuccess: onDone,
            }}
            disabled={!allOk || !form.symbol || !form.name}
            variant="default"
          >
            Review add transaction
          </AdminAction>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      {children}
    </div>
  );
}
