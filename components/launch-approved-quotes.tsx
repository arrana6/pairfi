"use client";

import { useAssets } from "@/hooks/use-api";
import { PairTicker } from "@/components/pair-identity";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** Shows only ACTIVE registry quotes. Grows automatically when new assets are approved. */
export function LaunchApprovedQuotes({ className }: { className?: string }) {
  const { data, isLoading, isError } = useAssets("ACTIVE", { source: "registry" });
  const quotes = (data?.assets ?? []).filter((a) => a.status === "ACTIVE");

  return (
    <section className={cn("rounded-md border bg-card p-4 md:p-5", className)}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="kicker">Approved quote assets</p>
          <h2 className="mt-1 text-lg font-semibold tracking-tight">Reusable quotes from the Asset Registry</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            These contracts stay available for later launches unless the protocol pauses or deprecates them. The list is
            read from DEXOMO&apos;s on-chain registry — it is not a hardcoded ticker sheet.
          </p>
        </div>
        <span className="rounded border px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
          Registry · ACTIVE
        </span>
      </div>
      {isLoading ? (
        <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-3">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : isError ? <p role="status" className="mt-4 text-sm text-muted-foreground">Quote assets are temporarily unavailable. Please try again.</p> : quotes.length === 0 ? (
        <p className="mt-4 rounded-md border border-dashed p-4 text-sm text-muted-foreground">
          No ACTIVE quote assets are registered yet. The protocol team must add and approve a real contract in the Asset
          Registry before a launch can choose a quote.
        </p>
      ) : (
        <ul className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
          {quotes.map((quote) => (
            <li key={quote.address} className="rounded-md border bg-background/40 px-3 py-3">
              <PairTicker base="TOKEN" quote={quote.symbol} size="sm" />
              <p className="mt-1.5 font-mono text-[11px] leading-snug text-muted-foreground">
                {quote.address.slice(0, 6)}…{quote.address.slice(-4)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}