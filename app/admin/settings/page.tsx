"use client";

import { useState } from "react";
import { parseEther, formatEther } from "viem";
import { useReadContract } from "wagmi";
import { useConfig } from "@/hooks/use-api";
import { useAdminSession } from "@/hooks/use-admin";
import { PairFiFactoryAbi, OracleAdapterAbi } from "@/lib/abis";
import { addresses } from "@/lib/chain/addresses";
import { AdminAction } from "@/components/admin/admin-action";
import { PageHeader, Panel, KV } from "@/components/admin/admin-ui";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Pill } from "@/components/status-badge";
import { activeChain } from "@/lib/chain/config";
import { formatTokenAmount, timeAgo } from "@/lib/format";

export default function AdminSettings() {
  const { data: config, refetch } = useConfig();
  const { me } = useAdminSession();
  const { data: launchConfig, refetch: refetchLaunch } = useReadContract({ address: addresses.factory, abi: PairFiFactoryAbi, functionName: "launchConfig" });
  const { data: staleness, refetch: refetchStale } = useReadContract({ address: addresses.oracleAdapter, abi: OracleAdapterAbi, functionName: "stalenessThreshold" });

  const [target, setTarget] = useState("");
  const [vq, setVq] = useState("");
  const [stale, setStale] = useState("");

  const newTargetUsd = target ? parseEther(target || "0") : launchConfig?.[1] ?? 0n;
  const newVq = vq ? Number(vq) : launchConfig?.[2] ?? 2500;
  const newStale = stale ? BigInt(Math.round(Number(stale) * 3600)) : staleness ?? 0n;

  return (
    <div className="space-y-5">
      <PageHeader title="Settings" description="Environment, session and protocol-level configuration. All on-chain parameters route through governance." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Environment">
          <dl>
            <KV k="Chain" v={`${activeChain.name} (${activeChain.id})`} />
            <KV k="RPC" v={activeChain.rpcUrls.default.http[0]} />
            <KV k="Explorer" v={config?.chain.explorer ?? "not configured"} />
            <KV k="Environment" v={config?.chain.local ? <Pill tone="amber">local anvil</Pill> : config?.chain.testnet ? <Pill tone="amber">testnet</Pill> : <Pill tone="green">production</Pill>} />
            <KV k="Indexer head" v={config?.indexer ? `block ${config.indexer.lastBlock} · ${timeAgo(config.indexer.updatedAt)}` : "no data"} />
            <KV k="Test assets" v={config?.testAssets.length ? config.testAssets.map((t) => t.symbol).join(", ") : "none"} />
          </dl>
        </Panel>
        <Panel title="Your session">
          <dl>
            <KV k="Wallet" v={<span className="mono">{me?.wallet}</span>} />
            <KV k="Portal roles" v={me?.roles?.join(", ")} />
            <KV
              k="On-chain roles"
              v={
                Object.entries(me?.onChainRoles ?? {})
                  .filter(([, v]) => v)
                  .map(([k]) => k)
                  .join(", ") || "none"
              }
            />
            <KV k="Session" v="8h, httpOnly cookie, SIWE-signed" />
            <KV k="2FA" v="Wallet signature (hardware wallet recommended). Multisig is the second factor for sensitive actions." />
          </dl>
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Standard Launch configuration" description="Applies to future launches only. DEFAULT_ADMIN via multisig + timelock.">
          <dl className="mb-3">
            <KV k="Total supply" v={launchConfig ? `${formatTokenAmount(launchConfig[0], 18, 0)} tokens` : "—"} />
            <KV k="Graduation target" v={launchConfig ? `$${Number(formatEther(launchConfig[1])).toLocaleString()}` : "—"} />
            <KV k="Initial virtual quote" v={launchConfig ? `${launchConfig[2] / 100}% of target` : "—"} />
          </dl>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">New graduation target (USD)</Label>
              <Input value={target} onChange={(e) => setTarget(e.target.value)} placeholder={launchConfig ? formatEther(launchConfig[1]) : ""} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Virtual quote (bps of target)</Label>
              <Input value={vq} onChange={(e) => setVq(e.target.value)} placeholder={String(launchConfig?.[2] ?? "")} />
            </div>
          </div>
          <div className="mt-3">
            <AdminAction
              spec={{
                title: "Update launch configuration",
                auditAction: "LAUNCH_CONFIG_CHANGE",
                target: addresses.factory,
                targetLabel: "PairFiFactory",
                abi: PairFiFactoryAbi,
                functionName: "setLaunchConfig",
                args: [{ totalSupply: launchConfig?.[0] ?? 0n, graduationTargetUsd: newTargetUsd, virtualQuoteBps: newVq }],
                requiredRole: "DEFAULT_ADMIN_ROLE",
                governance: "multisig+timelock",
                oldValue: launchConfig ? `$${formatEther(launchConfig[1])} / ${launchConfig[2]} bps` : undefined,
                newValue: `$${formatEther(newTargetUsd)} / ${newVq} bps`,
                onSuccess: () => {
                  refetchLaunch();
                  refetch();
                },
              }}
              disabled={!launchConfig || (!target && !vq) || !(newVq > 0 && newVq <= 10_000)}
            >
              Review configuration change
            </AdminAction>
          </div>
        </Panel>
        <Panel title="Oracle staleness threshold" description="Feeds older than this are STALE and block new launches.">
          <dl className="mb-3">
            <KV k="Current" v={staleness !== undefined ? `${Number(staleness) / 3600} hours` : "—"} />
          </dl>
          <div className="space-y-1">
            <Label className="text-xs">New threshold (hours)</Label>
            <Input value={stale} onChange={(e) => setStale(e.target.value)} placeholder={staleness !== undefined ? String(Number(staleness) / 3600) : ""} />
          </div>
          <div className="mt-3">
            <AdminAction
              spec={{
                title: "Update oracle staleness threshold",
                auditAction: "ORACLE_STALENESS_CHANGE",
                target: addresses.oracleAdapter,
                targetLabel: "OracleAdapter",
                abi: OracleAdapterAbi,
                functionName: "setStalenessThreshold",
                args: [newStale],
                requiredRole: "DEFAULT_ADMIN_ROLE",
                governance: "multisig+timelock",
                oldValue: staleness !== undefined ? `${Number(staleness) / 3600}h` : undefined,
                newValue: `${Number(newStale) / 3600}h`,
                onSuccess: () => refetchStale(),
              }}
              disabled={!stale || newStale <= 0n}
            >
              Review threshold change
            </AdminAction>
          </div>
        </Panel>
      </div>
    </div>
  );
}
