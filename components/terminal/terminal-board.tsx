"use client";

/**
 * Legacy combined home board (PairFi-native + Discovery venues on one table).
 * Product home no longer mounts this — use `/discovery` for Terminal markets and `/markets` for Native.
 * Kept for reference / possible deep links; do not reintroduce as the default Overview.
 */

import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { VenueBadge } from "@/components/discovery/venue-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useTerminalMarkets, type HomeMarketRow } from "@/hooks/use-api";
import { PUBLIC_COPY } from "@/lib/home/public-copy";
import { formatCount, formatPercent, formatQuotePrice, formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

const BOARDS = [
  ["all", "All"],
  ["trending", "Trending"],
  ["new", "New"],
  ["volume", "Volume"],
  ["liquidity", "Liquidity"],
] as const;

const VENUES = [
  ["all", "All venues"],
  ["pairfi", "PairFi"],
  ["uniswap-v4", "Uniswap V4"],
  ["uniswap-v2", "Uniswap V2"],
] as const;

export function TerminalBoard() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <TerminalBoardInner />
    </Suspense>
  );
}

function TerminalBoardInner() {
  const sp = useSearchParams();
  const pathname = usePathname();
  const board = BOARDS.some(([id]) => id === sp.get("board")) ? sp.get("board")! : "all";
  const venue = VENUES.some(([id]) => id === sp.get("venue")) ? sp.get("venue")! : "all";
  const offset = Math.max(0, Number(sp.get("offset") ?? 0) || 0);
  const limit = 25;
  const { data, isLoading, isError } = useTerminalMarkets({ board, venue, offset, limit });
  const rows = data?.markets ?? [];
  const unavailable = (isError && !data) || (rows.length === 0 && Boolean(data?.nativeError || data?.discoveryError));

  const href = (next: Record<string, string | undefined>) => {
    const params = new URLSearchParams(sp.toString());
    for (const [key, value] of Object.entries(next)) {
      if (!value) params.delete(key);
      else params.set(key, value);
    }
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };

  return (
    <section id="terminal" className="space-y-4" aria-label="Terminal markets">
      <div>
        <p className="kicker text-primary">Terminal</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight md:text-3xl">Markets</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          PairFi-native markets and Robinhood Chain markets on one board. A PairFi row opens its pair. An external row opens the discovery market.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2" aria-label="Market boards">
        {BOARDS.map(([id, label]) => (
          <Link key={id} href={href({ board: id === "all" ? undefined : id, offset: undefined })} className={chip(board === id)} aria-current={board === id ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2" aria-label="Venues">
        {VENUES.map(([id, label]) => (
          <Link key={id} href={href({ venue: id === "all" ? undefined : id, offset: undefined })} className={chip(venue === id)} aria-current={venue === id ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </div>

      {data?.nativeError ? <p role="status" className="text-xs text-muted-foreground">{data.nativeError}</p> : null}
      {data?.discoveryError ? <p role="status" className="text-xs text-muted-foreground">{data.discoveryError}</p> : null}
      {data?.rankingError ? <p role="status" className="text-xs text-muted-foreground">{data.rankingError}</p> : null}
      {isError && data ? <p role="status" className="text-xs text-muted-foreground">Refresh unavailable. Showing the previous response.</p> : null}
      {rows.some((row) => row.metricsCoverage === "incomplete") ? <p role="status" className="text-xs text-muted-foreground">{PUBLIC_COPY.partialHistory}</p> : null}

      {unavailable ? (
        <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">Unavailable</div>
      ) : !isLoading && rows.length === 0 ? (
        <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">{offset > 0 ? "No markets on this page" : PUBLIC_COPY.noMarkets}</div>
      ) : (
        <BoardTable rows={isLoading && !data ? undefined : rows} loading={isLoading && !data} />
      )}

      {data && (offset > 0 || (!unavailable && data.nextOffset != null)) ? (
        <div className="flex items-center justify-between text-sm">
          <Link href={href({ offset: offset - limit > 0 ? String(offset - limit) : undefined })} className={offset === 0 ? "pointer-events-none text-muted-foreground" : "text-primary"} aria-disabled={offset === 0}>
            Previous
          </Link>
          <p className="text-xs text-muted-foreground">{data.count == null ? "Markets" : `${data.count} markets`}</p>
          <Link href={data.nextOffset == null ? href({}) : href({ offset: String(data.nextOffset) })} className={data.nextOffset == null ? "pointer-events-none text-muted-foreground" : "text-primary"} aria-disabled={data.nextOffset == null}>
            Next
          </Link>
        </div>
      ) : null}
    </section>
  );
}

function BoardTable({ rows, loading }: { rows?: HomeMarketRow[]; loading?: boolean }) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full min-w-[880px] text-sm">
        <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-muted-foreground">
          <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
            <th className="text-left">Pair</th>
            <th className="text-left">Venue</th>
            <th className="text-right">Price</th>
            <th className="text-right">24H</th>
            <th className="text-right">Liquidity</th>
            <th className="text-right">Volume</th>
            <th className="text-right">Trades</th>
          </tr>
        </thead>
        <tbody>
          {loading && Array.from({ length: 6 }).map((_, index) => (
            <tr key={index} className="border-t"><td colSpan={7} className="px-3 py-2.5"><Skeleton className="h-6 w-full" /></td></tr>
          ))}
          {rows?.map((row) => (
            <tr key={row.id} className="border-t hover:bg-white/[0.02]" data-market-source={row.source}>
              <td className="px-3 py-2.5">
                <Link href={row.href} className="leading-tight">
                  <p className="font-medium">{row.pair}</p>
                  <p className="text-[11px] text-muted-foreground">{row.native ? "PairFi-native" : row.chainLabel}</p>
                </Link>
              </td>
              <td className="px-3">
                <VenueBadge classification={row.classification} venueName={row.venueLabel} venueId={row.venueId} />
              </td>
              <td className="tabular px-3 text-right">{priceCell(row)}</td>
              <td className={cn("tabular px-3 text-right", changeClass(row.change24hPct))}>{dash(row.change24hPct, (value) => formatPercent(value))}</td>
              <td className="tabular px-3 text-right">{dash(row.liquidityUsd, (value) => formatUsd(value))}</td>
              <td className="tabular px-3 text-right">{dash(row.volume24hUsd, (value) => formatUsd(value))}</td>
              <td className="tabular px-3 text-right">{row.trades == null ? "—" : formatCount(row.trades)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function chip(active: boolean) {
  return `rounded-md border px-2.5 py-1.5 text-xs ${active ? "bg-white/5 border-primary/40" : "bg-card hover:border-primary/40"}`;
}

function dash(value: string | number | null | undefined, format?: (value: string | number) => string) {
  if (value == null || value === "") return "—";
  return format ? format(value) : String(value);
}

function priceCell(row: HomeMarketRow) {
  if (row.priceUsd != null) return formatUsd(row.priceUsd, false);
  if (row.priceQuote != null) return formatQuotePrice(row.priceQuote, row.quote.symbol);
  return "—";
}

function changeClass(value: string | null) {
  if (value == null) return "text-muted-foreground";
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount === 0) return "";
  return amount > 0 ? "text-emerald-300" : "text-rose-300";
}
