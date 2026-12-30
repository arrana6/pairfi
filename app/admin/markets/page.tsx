"use client";

import { useState } from "react";
import Link from "next/link";
import type { Address, Hex } from "viem";
import { useAdminQuery, useAdminMutation } from "@/hooks/use-admin";
import { useNarratives, useToken } from "@/hooks/use-api";
import type { Market } from "@/lib/api/types";
import { PairRegistryAbi } from "@/lib/abis";
import { addresses } from "@/lib/chain/addresses";
import { AdminAction } from "@/components/admin/admin-action";
import { AdminTable, EmptyRow, PageHeader, Panel } from "@/components/admin/admin-ui";
import { MarketStatusBadge, Pill } from "@/components/status-badge";
import { isV4Graduated } from "@/lib/product/graduation";
import { ExplorerLink } from "@/components/explorer-link";
import { AddPairPanel } from "@/components/add-pair-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { formatCount, formatUsd, timeAgo } from "@/lib/format";

export default function AdminMarkets() {
  const [q, setQ] = useState("");
  const { data, isLoading, refetch } = useAdminQuery<{ markets: Market[] }>("markets", `/api/admin/markets?q=${encodeURIComponent(q)}`);

  return (
    <div>
      <PageHeader title="Markets" description="Pause is a protocol status. It does not trap an in-progress graduation, and a deprecated pair can still complete graduation. Global trading pause blocks a normal graduate(); emergency completion, when used, still sends liquidity to the deterministic V4 destination. Hide and Flag are discovery-only.">
        <Input placeholder="Search AIDOG/NVDA, address…" value={q} onChange={(e) => setQ(e.target.value)} className="h-8 w-64" />
      </PageHeader>
      <ManageTokenPairs />
      <AdminTable columns={["Pair", "Status", "Price", "Volume 24h", "Liquidity", "Holders", "Health", "Age", "Discovery", "Actions"]} minWidth={1100}>
        {isLoading && <EmptyRow colSpan={10}>Loading…</EmptyRow>}
        {data && data.markets.length === 0 && <EmptyRow colSpan={10}>No markets.</EmptyRow>}
        {data?.markets.map((m) => (
          <tr key={m.pairId}>
            <td>
              <Link href={`/pairs/${m.pairId}`} className="font-medium hover:underline">
                {m.symbol}
              </Link>
              <div className="text-[10px] text-muted-foreground">
                {m.isPrimary ? "Primary" : "Secondary"} · <ExplorerLink value={m.bondingCurve} />
              </div>
            </td>
            <td>
              <MarketStatusBadge market={m} />
            </td>
            <td className="tabular">{formatUsd(m.priceUsd, false)}</td>
            <td className="tabular">{formatUsd(m.volume24hUsd)}</td>
            <td className="tabular">{formatUsd(m.liquidityUsd)}</td>
            <td className="tabular">{formatCount(m.holderCount)}</td>
            <td className="tabular">{m.health}</td>
            <td className="text-muted-foreground">{timeAgo(m.createdAt)}</td>
            <td>
              <div className="flex gap-1">
                {m.hidden && <Pill tone="neutral">hidden</Pill>}
                {m.flagged && <Pill tone="amber">flagged</Pill>}
              </div>
            </td>
            <td>
              <div className="flex flex-wrap gap-1">
                <MarketActions m={m} onDone={() => refetch()} />
              </div>
            </td>
          </tr>
        ))}
      </AdminTable>
    </div>
  );
}

function MarketActions({ m, onDone }: { m: Market; onDone: () => void }) {
  const mutate = useAdminMutation<{ action: string; note?: string; narratives?: string[] }>(`/api/admin/markets/${m.pairId}`, "POST", ["markets", "stats"]);
  const pairId = m.pairId as Hex;
  const [reason, setReason] = useState("");

  return (
    <>
      {m.status !== "PAUSED" && m.status !== "DEPRECATED" && (
        <Dialog>
          <DialogTrigger asChild>
            <Button size="xs" variant="outline">
              Pause
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>Pause {m.symbol}</DialogTitle>
            </DialogHeader>
            <p className="text-xs text-muted-foreground">
              {m.status === "GRADUATED"
                ? isV4Graduated(m)
                  ? "This market graduated to Uniswap V4. Pausing sets protocol status and discovery only. The V4 pool stays on-chain. Public DEXOMO V4 trading is not enabled."
                  : "This market graduated to a legacy V2 pool. Pausing sets protocol status and discovery; the Uniswap V2 pool itself cannot be halted by DEXOMO."
                : "Halts buy and sell on the bonding curve. Pause does not trap graduation if the target is already reached. Users keep their tokens; nothing is moved."}
            </p>
            <Input placeholder="Reason (recorded on-chain)" value={reason} onChange={(e) => setReason(e.target.value)} />
            <DialogFooter>
              <AdminAction
                spec={{
                  title: `Pause market ${m.symbol}`,
                  description: reason || "Pause via PairRegistry",
                  auditAction: "MARKET_PAUSE",
                  target: addresses.pairRegistry,
                  targetLabel: "PairRegistry",
                  abi: PairRegistryAbi,
                  functionName: "pauseMarket",
                  args: [pairId, reason || "admin pause"],
                  requiredRole: "RISK_MANAGER_ROLE",
                  alternativeRoles: ["EMERGENCY_ROLE"],
                  auditTarget: m.pairId,
                  oldValue: m.status,
                  newValue: "PAUSED",
                  onSuccess: onDone,
                }}
                variant="destructive"
              >
                Continue
              </AdminAction>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {m.status === "PAUSED" && (
        <AdminAction
          spec={{
            title: `Unpause market ${m.symbol}`,
            auditAction: "MARKET_UNPAUSE",
            target: addresses.pairRegistry,
            targetLabel: "PairRegistry",
            abi: PairRegistryAbi,
            functionName: "unpauseMarket",
            args: [pairId],
            requiredRole: "RISK_MANAGER_ROLE",
            alternativeRoles: ["DEFAULT_ADMIN_ROLE"],
            auditTarget: m.pairId,
            oldValue: "PAUSED",
            onSuccess: onDone,
          }}
          size="xs"
        >
          Unpause
        </AdminAction>
      )}
      {m.status !== "DEPRECATED" && (
        <AdminAction
          spec={{
            title: `Deprecate market ${m.symbol}`,
            description: "Permanently retires the market from protocol discovery. Curve trading is halted. A deprecated pair can still complete graduation if it is already in progress. Requires the super admin (timelocked multisig).",
            auditAction: "MARKET_DEPRECATE",
            target: addresses.pairRegistry,
            targetLabel: "PairRegistry",
            abi: PairRegistryAbi,
            functionName: "deprecateMarket",
            args: [pairId, "deprecated by governance"],
            requiredRole: "DEFAULT_ADMIN_ROLE",
            governance: "multisig+timelock",
            auditTarget: m.pairId,
            oldValue: m.status,
            newValue: "DEPRECATED",
            onSuccess: onDone,
          }}
          size="xs"
          variant="ghost"
        >
          Deprecate
        </AdminAction>
      )}
      <Button size="xs" variant="ghost" onClick={() => mutate.mutate({ action: m.hidden ? "unhide" : "hide" })} disabled={mutate.isPending}>
        {m.hidden ? "Unhide" : "Hide"}
      </Button>
      <Button size="xs" variant="ghost" onClick={() => mutate.mutate(m.flagged ? { action: "unflag" } : { action: "flag", note: "Under protocol review" })} disabled={mutate.isPending}>
        {m.flagged ? "Unflag" : "Flag"}
      </Button>
      <NarrativeEditor m={m} onSave={(slugs) => mutate.mutate({ action: "narratives", narratives: slugs })} />
    </>
  );
}

function NarrativeEditor({ m, onSave }: { m: Market; onSave: (slugs: string[]) => void }) {
  const { data } = useNarratives();
  const [selected, setSelected] = useState<string[]>(m.narratives);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="xs" variant="ghost">
          Narratives
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Narratives for {m.symbol}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5">
          {data?.narratives.map((n) => {
            const on = selected.includes(n.slug);
            return (
              <button key={n.slug} type="button" onClick={() => setSelected(on ? selected.filter((s) => s !== n.slug) : [...selected, n.slug])} className={`rounded border px-2 py-1 text-xs ${on ? "border-primary bg-primary/15" : "hover:bg-muted"}`}>
                {n.name}
              </button>
            );
          })}
        </div>
        <DialogFooter>
          <Button size="sm" onClick={() => onSave(selected)}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ManageTokenPairs() {
  const [addr, setAddr] = useState("");
  const valid = /^0x[0-9a-fA-F]{40}$/.test(addr);
  const { data, refetch } = useToken(valid ? addr : undefined);

  return (
    <Panel
      title="Manage pairs"
      description="Look up a token contract to see current markets and available quote assets. Additional pairs reuse the same token CA. Only registered, active quotes can be used."
      className="mb-4"
    >
      <div className="max-w-md space-y-1">
        <Input value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="Token CA 0x…" className="mono" />
      </div>
      {valid && !data && <p className="mt-2 text-xs text-muted-foreground">No indexed token at that address.</p>}
      {data && (
        <div className="mt-3 space-y-3">
          <p className="text-sm">
            <span className="font-semibold">{data.token.symbol}</span>{" "}
            <span className="text-muted-foreground">{data.token.name}</span> ·{" "}
            <ExplorerLink value={data.token.address} kind="token" />
          </p>
          <div className="flex flex-wrap gap-1">
            {data.markets.map((m) => (
              <Link key={m.pairId} href={`/pairs/${m.pairId}`}>
                <Pill tone={m.isPrimary ? "blue" : "neutral"}>
                  {data.token.symbol}/{m.quote.symbol}
                  {m.isPrimary ? " · Primary" : ""}
                  {` · ${m.status}`}
                </Pill>
              </Link>
            ))}
          </div>
          <AddPairPanel
            tokenAddress={data.token.address}
            tokenSymbol={data.token.symbol}
            existingQuotes={data.markets.map((m) => m.quote.address.toLowerCase())}
            primaryGraduated={data.markets.some((m) => m.isPrimary && m.status === "GRADUATED")}
            indexedToken
            onDone={() => refetch()}
          />
        </div>
      )}
    </Panel>
  );
}

export type { Address };
