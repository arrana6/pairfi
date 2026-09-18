"use client";

import { ExternalLink, Copy, Check } from "lucide-react";
import { useState } from "react";
import { explorerUrl } from "@/lib/chain/config";
import { useConfig } from "@/hooks/use-api";
import { shortAddress } from "@/lib/format";
import { cn } from "@/lib/utils";

export function ExplorerLink({
  value,
  kind = "address",
  label,
  className,
  full = false,
  chainId,
}: {
  value: string;
  /** bytes32 is copy-only. Never treat a V4 poolId as an explorer address. */
  kind?: "tx" | "address" | "token" | "bytes32";
  label?: string;
  className?: string;
  full?: boolean;
  /** When set, use that chain's explorer instead of the active PairFi execution chain. */
  chainId?: number;
}) {
  const [copied, setCopied] = useState(false);
  const { data: config } = useConfig();
  const live = Boolean(config?.dataMode === "live" && config.liveExplorer);
  const explorerBase = chainId != null ? null : live ? config!.liveExplorer!.replace(/\/$/, "") : null;
  const copyOnly = kind === "bytes32";
  const url = copyOnly
    ? null
    : explorerBase
      ? `${explorerBase}/${kind === "tx" ? "tx" : kind === "token" ? "token" : "address"}/${value}`
      : explorerUrl(kind, value, chainId);
  const text = label ?? (full ? value : shortAddress(value, kind === "tx" ? 6 : 4));

  const copy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  if (!value || /^0x0{40}$/i.test(value) || /^0x0{64}$/i.test(value)) {
    return <span className={cn("text-muted-foreground", className)}>—</span>;
  }

  return (
    <span className={cn("inline-flex items-center gap-1 mono text-xs", className)}>
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-foreground/80 hover:text-primary" title="View on Explorer">
          {text}
          <ExternalLink className="size-3 opacity-60" />
        </a>
      ) : (
        <span className="text-foreground/80" title={value}>
          {text}
        </span>
      )}
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          void copy();
        }}
        className="text-muted-foreground hover:text-foreground"
        aria-label="Copy"
      >
        {copied ? <Check className="size-3 text-emerald-400" /> : <Copy className="size-3" />}
      </button>
    </span>
  );
}
