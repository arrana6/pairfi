"use client";

import { useMemo, useState } from "react";
import { Search, ShieldCheck } from "lucide-react";
import type { Asset, AssetType } from "@/lib/api/types";
import { useAssets } from "@/hooks/use-api";
import { TokenAvatar } from "@/components/token-avatar";
import { StatusBadge, assetTypeLabel } from "@/components/status-badge";
import { ExplorerLink } from "@/components/explorer-link";
import { Skeleton } from "@/components/ui/skeleton";
import { formatUsd, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

const CATEGORIES: { key: "all" | AssetType; label: string }[] = [
  { key: "all", label: "All" },
  { key: "CRYPTO", label: "Crypto" },
  { key: "STABLECOIN", label: "Stablecoins" },
  { key: "STOCK_TOKEN", label: "Stock Tokens" },
  { key: "ETF", label: "ETFs" },
  { key: "COMMODITY", label: "Commodities" },
  { key: "RWA", label: "RWAs" },
  { key: "FAN_TOKEN", label: "Fan Tokens" },
  { key: "OTHER", label: "Other" },
];

export function AssetSelector({ value, onChange }: { value: Asset | null; onChange: (a: Asset) => void }) {
  const { data, isLoading, isError, refetch } = useAssets("ACTIVE", { source: "registry" });
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");

  const categories = useMemo(() => {
    const present = new Set((data?.assets ?? []).filter((a) => a.status === "ACTIVE").map((a) => a.type));
    return CATEGORIES.filter((c) => c.key === "all" || present.has(c.key));
  }, [data]);
  const activeCat = categories.some((c) => c.key === cat) ? cat : "all";

  const list = useMemo(() => {
    const all = data?.assets ?? [];
    return all
      .filter((a) => a.status === "ACTIVE")
      .filter((a) => activeCat === "all" || a.type === activeCat)
      .filter((a) => !q || a.symbol.toLowerCase().includes(q.toLowerCase()) || a.name.toLowerCase().includes(q.toLowerCase()) || a.address.toLowerCase() === q.toLowerCase());
  }, [data, q, activeCat]);

  return (
    <div className="space-y-3">
      <div className="flex h-9 items-center gap-2 rounded-md border bg-input/30 px-3 text-sm focus-within:border-ring">
        <Search className="size-4 text-muted-foreground" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search assets…" aria-label="Search assets" className="w-full bg-transparent outline-none" />
      </div>
      {categories.length > 3 && (
        <div className="flex gap-1 overflow-x-auto pb-1 text-xs">
          {categories.map((c) => (
            <button key={c.key} type="button" onClick={() => setCat(c.key)} className={cn("shrink-0 rounded-md border px-2.5 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", activeCat === c.key ? "border-primary bg-primary/10 text-foreground" : "text-muted-foreground hover:text-foreground")}>
              {c.label}
            </button>
          ))}
        </div>
      )}
      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <ShieldCheck className="size-3.5 text-emerald-400" /> Choose an approved quote asset. Check its contract address before launching.
      </p>
      {isLoading ? (
        <div className="grid gap-2 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : isError ? (
        <p role="alert" className="rounded-md border p-4 text-sm">Quote assets are temporarily unavailable. <button className="text-primary" onClick={() => void refetch()}>Retry</button></p>
      ) : list.length === 0 ? (
        <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">No approved quote assets match. Try another search.</div>
      ) : (
        <div className="grid gap-2 md:grid-cols-2">
          {list.map((a) => {
            const selected = value?.address === a.address;
            const disabled = a.status !== "ACTIVE" || a.oracleStatus !== "HEALTHY";
            return (
              <div
                key={a.address}
                role="button"
                tabIndex={disabled ? -1 : 0}
                aria-disabled={disabled}
                onClick={() => {
                  if (!disabled) onChange(a);
                }}
                onKeyDown={(e) => {
                  if (disabled) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onChange(a);
                  }
                }}
                className={cn(
                  "flex flex-col gap-2 rounded-md border bg-card p-3 text-left transition-colors",
                  selected ? "border-primary ring-1 ring-primary/40" : "hover:border-white/20",
                  disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
                )}
              >
                <div className="flex items-center gap-3">
                  <TokenAvatar symbol={a.symbol} size={36} />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{a.symbol}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {a.name} · {assetTypeLabel(a.type)}
                    </p>
                  </div>
                  <StatusBadge status={a.verificationLevel} />
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                  <dt className="text-muted-foreground">Contract</dt>
                  <dd>
                    <ExplorerLink value={a.address} kind="token" />
                  </dd>
                  <dt className="text-muted-foreground">Oracle</dt>
                  <dd className="flex items-center gap-1">
                    <StatusBadge status={a.oracleStatus} /> {a.oracleUpdatedAt && <span className="text-muted-foreground">{timeAgo(a.oracleUpdatedAt)}</span>}
                  </dd>
                  <dt className="text-muted-foreground">Reference price</dt>
                  <dd className="tabular">{formatUsd(a.priceUsd, false)}</dd>
                  <dt className="text-muted-foreground">Status</dt>
                  <dd>
                    <StatusBadge status={a.status} />
                  </dd>
                </dl>
                {disabled && <p className="text-[11px] text-amber-300">{a.status !== "ACTIVE" ? "Paused in registry — cannot be selected for new markets." : "Oracle not healthy — launches are blocked on-chain until the feed recovers."}</p>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
