"use client";

import { useState } from "react";
import { Siren } from "lucide-react";
import { useConfig } from "@/hooks/use-api";
import { EmergencyManagerAbi } from "@/lib/abis";
import { addresses } from "@/lib/chain/addresses";
import { AdminAction } from "@/components/admin/admin-action";
import { PageHeader, Panel } from "@/components/admin/admin-ui";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export default function AdminEmergency() {
  const { data, refetch } = useConfig();
  const p = data?.protocol;
  const [reason, setReason] = useState("");

  const items = [
    { key: "launchesPaused", label: "Launches", paused: p?.launchesPaused, pause: "pauseLaunches", unpause: "unpauseLaunches", note: "Blocks PairFiFactory.launch. Existing markets keep trading." },
    { key: "tradingPaused", label: "Trading", paused: p?.tradingPaused, pause: "pauseTrading", unpause: "unpauseTrading", note: "Halts buy and sell on bonding curves. Global trading pause blocks a normal graduate(); emergency completion, when used, still sends liquidity to the deterministic V4 destination. Legacy V2 pools remain outside protocol control." },
    { key: "assetRegistryPaused", label: "Asset Registry", paused: p?.assetRegistryPaused, pause: "pauseAssetRegistry", unpause: "unpauseAssetRegistry", note: "Freezes registry mutations and blocks new launches (quote validation unavailable)." },
  ] as const;

  return (
    <div className="space-y-5">
      <PageHeader title="Emergency Control Center" description="Pausing is available to EMERGENCY_ROLE immediately (no timelock). Un-pausing requires the super admin — a deliberate, reviewed recovery." />

      <div className="grid gap-3 md:grid-cols-4">
        <Status label="Protocol" active={!(p?.launchesPaused || p?.tradingPaused || p?.assetRegistryPaused)} />
        <Status label="Launches" active={!p?.launchesPaused} />
        <Status label="Trading" active={!p?.tradingPaused} />
        <Status label="Asset Registry" active={!p?.assetRegistryPaused} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {items.map((i) => (
          <Panel key={i.key} title={i.label} description={i.note}>
            <div className="flex items-center justify-between">
              <span className={cn("text-sm font-semibold", i.paused ? "text-rose-300" : "text-emerald-300")}>{i.paused ? "PAUSED" : "ACTIVE"}</span>
              {i.paused ? (
                <AdminAction
                  spec={{
                    title: `Resume ${i.label.toLowerCase()}`,
                    auditAction: `EMERGENCY_${i.unpause.toUpperCase()}`,
                    target: addresses.emergencyManager,
                    targetLabel: "EmergencyManager",
                    abi: EmergencyManagerAbi,
                    functionName: i.unpause,
                    args: [],
                    requiredRole: "DEFAULT_ADMIN_ROLE",
                    governance: "multisig",
                    oldValue: "PAUSED",
                    newValue: "ACTIVE",
                    onSuccess: () => refetch(),
                  }}
                >
                  Resume
                </AdminAction>
              ) : (
                <AdminAction
                  spec={{
                    title: `Pause ${i.label.toLowerCase()}`,
                    auditAction: `EMERGENCY_${i.pause.toUpperCase()}`,
                    target: addresses.emergencyManager,
                    targetLabel: "EmergencyManager",
                    abi: EmergencyManagerAbi,
                    functionName: i.pause,
                    args: [],
                    requiredRole: "EMERGENCY_ROLE",
                    alternativeRoles: ["DEFAULT_ADMIN_ROLE"],
                    oldValue: "ACTIVE",
                    newValue: "PAUSED",
                    onSuccess: () => refetch(),
                  }}
                  variant="destructive"
                >
                  Pause {i.label.toLowerCase()}
                </AdminAction>
              )}
            </div>
          </Panel>
        ))}
      </div>

      <Panel title="Global pause" description="Pauses launches, trading and the asset registry in one transaction. Multisig-protected by policy; the reason is emitted on-chain." className="border-rose-500/30">
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required, emitted on-chain)" className="md:max-w-md" />
          <AdminAction
            spec={{
              title: "GLOBAL PAUSE",
              description: reason,
              auditAction: "EMERGENCY_GLOBAL_PAUSE",
              target: addresses.emergencyManager,
              targetLabel: "EmergencyManager",
              abi: EmergencyManagerAbi,
              functionName: "globalPause",
              args: [reason],
              requiredRole: "EMERGENCY_ROLE",
              alternativeRoles: ["DEFAULT_ADMIN_ROLE"],
              governance: "multisig",
              newValue: "ALL PAUSED",
              onSuccess: () => refetch(),
            }}
            variant="destructive"
            disabled={reason.trim().length < 4}
          >
            <Siren className="size-3.5" /> Global pause
          </AdminAction>
        </div>
        <p className="mt-3 text-[11px] text-muted-foreground">
          Specific markets and specific assets are paused from the Markets and Assets pages (PairRegistry.pauseMarket / AssetRegistry.pauseAsset). Pausing never moves user funds; holders keep custody of their tokens throughout.
        </p>
      </Panel>
    </div>
  );
}

function Status({ label, active }: { label: string; active: boolean }) {
  return (
    <div className="flex items-center justify-between rounded-md border bg-card px-4 py-3">
      <span className="text-sm">{label}</span>
      <span className={cn("flex items-center gap-2 text-xs font-semibold", active ? "text-emerald-300" : "text-rose-300")}>
        <span className={cn("size-2 rounded-full", active ? "bg-emerald-400" : "bg-rose-400")} /> {active ? "ACTIVE" : "PAUSED"}
      </span>
    </div>
  );
}
