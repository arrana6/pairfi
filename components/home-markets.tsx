"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useHomeMarkets, type HomeMarketRow } from "@/hooks/use-api";
import { VenueBadge } from "@/components/discovery/venue-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { formatPercent, formatQuotePrice, formatUsd, timeAgo, shortAddress } from "@/lib/format";
import { cn } from "@/lib/utils";

const BOARDS = [
  { id: "all", label: "All" },
  { id: "pairfi", label: "PairFi" },
  { id: "trending", label: "Trending" },
  { id: "new", label: "New" },
  { id: "volume", label: "Top Volume" },
  { id: "liquidity", label: "Liquidity" },
] as const;

const VENUES = [
  { id: "all", label: "All Venues" },
  { id: "pairfi", label: "PairFi" },
  { id: "uniswap-v4", label: "Uniswap V4" },
  { id: "uniswap-v2", label: "Uniswap V2" },
] as const;

function dash(value: string | number | null | undefined, format?: (v: string | number) => string) {
  if (value == null || value === "") return "—";
  if (format) return format(value);
  return String(value);
}

export function HomeMarkets() {
  const [board, setBoard] = useState<(typeof BOARDS)[number]["id"]>("all");
  const [venue, setVenue] = useState<(typeof VENUES)[number]["id"]>("all");
  const [offset, setOffset] = useState(0);
  const limit = 25;
  const { data, isLoading, isError } = useHomeMarkets({ board, venue, offset, limit });
  const rows = data?.markets ?? [];

  const empty = useMemo(() => {
    if (isLoading) return null;
    if (rows.length) return null;
    if (data?.nativeError) return "PairFi-native markets are temporarily unavailable.";
    if (data?.discoveryError && (data.pairFiCount ?? 0) === 0) {
      return "Robinhood market index is still catching up. PairFi markets will appear here when indexed.";
    }
    return "No markets match these filters yet.";
  }, [isLoading, rows.length, data]);

  return (
    <section id="live-robinhood-markets" className="space-y-4">
      <div>
        <p className="kicker text-primary">Markets</p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight">Live Robinhood Markets</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          PairFi-native markets first, then other Robinhood Chain venues. Missing values stay unavailable — they are never invented.
        </p>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Market filters">
          {BOARDS.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => {
                setBoard(b.id);
                setOffset(0);
              }}
              className={chip(board === b.id)}
            >
              {b.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5 sm:ml-auto" aria-label="Venue filter">
          {VENUES.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => {
                setVenue(v.id);
                setOffset(0);
              }}
              className={chip(venue === v.id)}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      {rows.some(m => !m.native && m.metricsCoverage === "incomplete") && (
        <p role="status" className="text-xs text-muted-foreground">Some markets do not yet have complete 24h coverage. Unavailable metrics are shown as —.</p>
      )}
      <p className="text-xs text-muted-foreground">External 24h metrics use completed five-minute windows.</p>
      {data?.nativeError && (
        <p role="status" className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
          PairFi-native markets are temporarily unavailable. Please try again shortly.
        </p>
      )}

      {data?.discoveryError && (
        <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
          External Robinhood markets are temporarily unavailable. Please try again shortly.
        </p>
      )}

      {isError && !data ? (
        <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
          Market explorer is temporarily unavailable. The rest of PairFi is unaffected.
        </div>
      ) : (
        <HomeMarketList rows={isLoading && !data ? undefined : rows} loading={isLoading && !data} empty={empty} />
      )}

      {data && (offset > 0 || data.nextOffset != null) && (
        <div className="flex items-center justify-between text-sm">
          <button
            type="button"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - limit))}
            className="text-primary disabled:text-muted-foreground"
          >
            Previous
          </button>
          <p className="text-xs text-muted-foreground">{data.count == null ? "Live market catalog" : `${data.count} markets`}</p>
          <button
            type="button"
            disabled={data.nextOffset == null}
            onClick={() => data.nextOffset != null && setOffset(data.nextOffset)}
            className="text-primary disabled:text-muted-foreground"
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}

function chip(active: boolean) {
  return cn(
    "rounded-md border px-2.5 py-1.5 text-xs",
    active ? "border-primary/40 bg-white/5" : "bg-card hover:border-primary/40",
  );
}

function HomeMarketList({
  rows,
  loading,
  empty,
}: {
  rows?: HomeMarketRow[];
  loading?: boolean;
  empty?: string | null;
}) {
  return (
    <>
      <div className="hidden overflow-hidden rounded-md border md:block">
        <table className="w-full text-sm">
          <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-muted-foreground">
            <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
              <th className="text-left">Pair</th>
              <th className="text-right">Price</th>
              <th className="text-right">24h</th>
              <th className="text-right">Liquidity</th>
              <th className="text-right">Vol 24h</th>
              <th className="text-right">Trades</th>
              <th className="text-right">Age</th>
              <th className="text-left">Venue</th>
            </tr>
          </thead>
          <tbody>
            {loading &&
              Array.from({ length: 6 }).map((_, i) => (
                <tr key={i} className="border-t">
                  <td colSpan={8} className="px-3 py-2.5">
                    <Skeleton className="h-6 w-full" />
                  </td>
                </tr>
              ))}
            {!loading && rows?.length === 0 && (
              <tr className="border-t">
                <td colSpan={8} className="px-3 py-10 text-center text-muted-foreground">
                  {empty}
                </td>
              </tr>
            )}
            {rows?.map((m) => (
              <tr key={m.id} className="border-t hover:bg-white/[0.02]">
                <td className="px-3 py-2.5">
                  <Link href={m.href} className="leading-tight">
                    <p className="font-medium">{m.pair}</p>{!m.native&&<p className="mt-0.5 font-mono text-[10px] text-muted-foreground">{shortAddress(m.base.address)} / {shortAddress(m.quote.address)}</p>}
                    <p className="text-[11px] text-muted-foreground">{m.native ? "PairFi Native" : m.chainLabel}</p>
                  </Link>
                </td>
                <td className="tabular px-3 text-right">{priceCell(m)}</td>
                <td className={cn("tabular px-3 text-right", changeClass(m.change24hPct))}>{dash(m.change24hPct, (v) => formatPercent(v))}</td>
                <td className="tabular px-3 text-right">{dash(m.liquidityUsd, (v) => formatUsd(v))}</td>
                <td className="tabular px-3 text-right">{dash(m.volume24hUsd, (v) => formatUsd(v))}</td>
                <td className="tabular px-3 text-right">{dash(m.native ? m.trades24h ?? m.trades : m.trades24h)}</td>
                <td className="px-3 text-right text-muted-foreground">{timeAgo(m.createdAt)}</td>
                <td className="px-3">
                  <span className="inline-flex flex-wrap items-center gap-1"><VenueBadge classification={m.classification} venueName={m.venueLabel} venueId={m.venueId} />{(m.poolCount??1)>1&&<span className="text-[10px] text-muted-foreground">· {m.poolCount} pools</span>}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="space-y-2 md:hidden">
        {loading && Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24" />)}
        {!loading && rows?.length === 0 && (
          <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">{empty}</div>
        )}
        {rows?.map((m) => (
          <Link key={m.id} href={m.href} className="block rounded-md border bg-card p-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-medium">{m.pair}</p>{!m.native&&<p className="mt-0.5 font-mono text-[10px] text-muted-foreground">{shortAddress(m.base.address)} / {shortAddress(m.quote.address)}</p>}
                <p className="text-[11px] text-muted-foreground">{priceCell(m)}</p>
              </div>
              <span className="inline-flex flex-wrap items-center gap-1"><VenueBadge classification={m.classification} venueName={m.venueLabel} venueId={m.venueId} />{(m.poolCount??1)>1&&<span className="text-[10px] text-muted-foreground">· {m.poolCount} pools</span>}</span>
            </div>
            <dl className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
              <div>
                <dt className="text-muted-foreground">24h</dt>
                <dd className={cn("tabular", changeClass(m.change24hPct))}>{dash(m.change24hPct, (v) => formatPercent(v))}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Liquidity</dt>
                <dd className="tabular">{dash(m.liquidityUsd, (v) => formatUsd(v))}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Volume</dt>
                <dd className="tabular">{dash(m.volume24hUsd, (v) => formatUsd(v))}</dd>
              </div>
            </dl>
          </Link>
        ))}
      </div>
    </>
  );
}

function priceCell(m: HomeMarketRow) {
  if (m.priceUsd != null) return formatUsd(m.priceUsd, false);
  if (m.priceQuote != null) return formatQuotePrice(m.priceQuote, m.quote.symbol);
  return "—";
}

function changeClass(value: string | null) {
  if (value == null) return "text-muted-foreground";
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return "";
  return n > 0 ? "text-emerald-300" : "text-rose-300";
}
