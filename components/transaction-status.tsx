"use client";

import { CheckCircle2, Loader2, XCircle, Wallet, Cog } from "lucide-react";
import type { TxState } from "@/hooks/use-transaction";
import { ExplorerLink } from "@/components/explorer-link";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const STAGES: { key: TxState["stage"]; label: string }[] = [
  { key: "preparing", label: "Preparing" },
  { key: "wallet", label: "Wallet confirmation" },
  { key: "pending", label: "Confirming" },
  { key: "confirmed", label: "Confirmed" },
];

export function TransactionStatus({ state, onDismiss, onRetry, className }: { state: TxState; onDismiss?: () => void; onRetry?: () => void; className?: string }) {
  if (state.stage === "idle") return null;
  const failed = state.stage === "failed";
  const confirmed = state.stage === "confirmed";
  const currentIdx = STAGES.findIndex((s) => s.key === state.stage);
  const unknown = state.chainStatus === "unknown";
  const indexingDelayed = confirmed && state.indexing === "delayed";
  const indexingPending = confirmed && state.indexing === "pending";
  const incomplete = state.workflow === "incomplete";
  const headline = failed && incomplete
    ? "Operation incomplete"
    : failed
    ? state.chainStatus === "replaced"
      ? "Transaction replaced"
      : state.chainStatus === "reverted"
        ? "Transaction reverted"
        : "Transaction failed"
    : confirmed
      ? "Transaction confirmed"
      : unknown
        ? "Confirmation status unknown"
        : state.label ?? "Working…";

  return (
    <div className={cn("rounded-md border bg-card/60 p-3 text-sm", failed && "border-rose-500/30", confirmed && "border-emerald-500/30", className)}>
      <div className="flex items-center gap-2">
        {failed ? (
          <XCircle className="size-4 text-rose-400" />
        ) : confirmed ? (
          <CheckCircle2 className="size-4 text-emerald-400" />
        ) : state.stage === "wallet" ? (
          <Wallet className="size-4 animate-pulse text-primary" />
        ) : state.stage === "preparing" ? (
          <Cog className="size-4 animate-spin text-primary" />
        ) : (
          <Loader2 className="size-4 animate-spin text-primary" />
        )}
        <span className="font-medium">
          {headline}
        </span>
      </div>
      {!failed && (
        <ol className="mt-3 grid grid-cols-4 gap-1 text-[11px]">
          {STAGES.map((s, i) => {
            const done = confirmed || i < currentIdx;
            const active = s.key === state.stage;
            return (
              <li key={s.key} className="flex flex-col gap-1">
                <span className={cn("h-0.5 rounded-full", done ? "bg-emerald-400" : active ? "bg-primary" : "bg-white/10")} />
                <span className={cn(done || active ? "text-foreground" : "text-muted-foreground")}>{s.label}</span>
              </li>
            );
          })}
        </ol>
      )}
      {failed && <p className="mt-2 text-rose-300">{state.error}</p>}
      {incomplete && (
        <p className="mt-2 text-amber-300">
          Earlier step(s) confirmed on-chain ({state.steps?.filter((s) => s.status === "confirmed").map((s) => s.label).join(", ")}); the operation itself did not complete.
        </p>
      )}
      {unknown && !failed && <p className="mt-2 text-amber-300">{state.message}</p>}
      {(indexingDelayed || indexingPending) && (
        <p className={cn("mt-2", indexingDelayed ? "text-amber-300" : "text-muted-foreground")}>
          {indexingDelayed ? "Confirmed on-chain. DEXOMO is still indexing the result; history may update shortly." : "Confirmed on-chain. Updating DEXOMO…"}
        </p>
      )}
      {confirmed && state.error && <p className="mt-2 text-amber-300">{state.error}</p>}
      <div className="mt-2 flex items-center justify-between gap-2">
        {state.hash ? <ExplorerLink value={state.hash} kind="tx" label="View on Explorer" /> : <span />}
        <div className="flex gap-2">
          {failed && onRetry && state.canRetry !== false && (
            <Button size="xs" variant="outline" onClick={onRetry}>
              Retry
            </Button>
          )}
          {(failed || confirmed) && onDismiss && (
            <Button size="xs" variant="ghost" onClick={onDismiss}>
              Dismiss
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
