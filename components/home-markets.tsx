"use client";

import Link from "next/link";
import { useState } from "react";
import { useHomeMarkets, type HomeMarketRow } from "@/hooks/use-api";
import { PUBLIC_COPY } from "@/lib/home/public-copy";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCount, formatPercent, formatQuotePrice, formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

export function HomeMarkets() {
  const [offset, setOffset] = useState(0);
  const limit = 25;
  const { data, isLoading, isError } = useHomeMarkets({ offset, limit });
  const rows = (data?.markets ?? []).filter((m) => m.native && m.source === "pairfi");
  const unavailable = Boolean(data?.nativeError) || (isError && !data);
  const empty = !isLoading && rows.length === 0;
  const message = unavailable ? PUBLIC_COPY.nativeUnavailable : empty ? PUBLIC_COPY.noMarkets : null;

  return (
    <section id="pairfi-markets" className="space-y-4">
      <div>
        <p className="kicker text-primary">Markets</p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight">PAIRFI MARKETS</h2>
        <p className="mt-1 text-sm text-muted-foreground">PairFi-native markets launched on PairFi. Bonding curve, graduation, and the same token after the pool opens.</p>
      </div>

      {rows.some((m) => m.metricsCoverage === "incomplete") && (
        <p role="status" className="text-xs text-muted-foreground">{PUBLIC_COPY.partialHistory}</p>
      )}

      {message ? (
        <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">{message}</div>
      ) : (
        <HomeMarketList rows={isLoading && !data ? undefined : rows} loading={isLoading && !data} />
      )}

      {data && !unavailable && (offset > 0 || data.nextOffset != null) && (
        <div className="flex items-center justify-between text-sm">
          <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))} className="text-primary disabled:text-muted-foreground">
            Previous
          </button>
          <p className="text-xs text-muted-foreground">{data.count == null ? "PairFi markets" : `${data.count} markets`}</p>
          <button type="button" disabled={data.nextOffset == null} onClick={() => data.nextOffset != null && setOffset(data.nextOffset)} className="text-primary disabled:text-muted-foreground">
            Next
          </button>
        </div>
      )}
    </section>
  );
}

function HomeMarketList({ rows, loading }: { rows?: HomeMarketRow[]; loading?: boolean }) {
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
              <th className="text-left">Status</th>
            </tr>
          </thead>
          <tbody>
            {loading && Array.from({ length: 6 }).map((_, i) => (
              <tr key={i} className="border-t"><td colSpan={7} className="px-3 py-2.5"><Skeleton className="h-6 w-full" /></td></tr>
            ))}
            {rows?.map((m) => (
              <tr key={m.id} className="border-t hover:bg-white/[0.02]">
                <td className="px-3 py-2.5">
                  <Link href={m.href} className="leading-tight">
                    <p className="font-medium">{m.pair}</p>
                    <p className="text-[11px] text-muted-foreground">PairFi-native</p>
                  </Link>
                </td>
                <td className="tabular px-3 text-right">{priceCell(m)}</td>
                <td className={cn("tabular px-3 text-right", changeClass(m.change24hPct))}>{dash(m.change24hPct, (v) => formatPercent(v))}</td>
                <td className="tabular px-3 text-right">{dash(m.liquidityUsd, (v) => formatUsd(v))}</td>
                <td className="tabular px-3 text-right">{dash(m.volume24hUsd, (v) => formatUsd(v))}</td>
                <td className="tabular px-3 text-right">{m.trades == null ? "—" : formatCount(m.trades)}</td>
                <td className="px-3"><StatusLabel label={m.statusLabel} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="space-y-2 md:hidden">
        {loading && Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28" />)}
        {rows?.map((m) => (
          <Link key={m.id} href={m.href} className="block rounded-md border bg-card p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium">{m.pair}</p>
                <p className="tabular text-sm">{priceCell(m)}</p>
              </div>
              <StatusLabel label={m.statusLabel} />
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-[11px] min-[390px]:grid-cols-4">
              <Stat k="24h" v={dash(m.change24hPct, (value) => formatPercent(value))} className={changeClass(m.change24hPct)} />
              <Stat k="Liquidity" v={dash(m.liquidityUsd, (value) => formatUsd(value))} />
              <Stat k="Volume" v={dash(m.volume24hUsd, (value) => formatUsd(value))} />
              <Stat k="Trades" v={m.trades == null ? "—" : formatCount(m.trades)} />
            </dl>
          </Link>
        ))}
      </div>
    </>
  );
}

function StatusLabel({ label }: { label?: string }) {
  return <span className="inline-flex rounded border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] uppercase tracking-wide text-foreground">{label ?? "—"}</span>;
}

function Stat({ k, v, className }: { k: string; v: string; className?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className={cn("tabular truncate", className)}>{v}</dd>
    </div>
  );
}

function dash(value: string | number | null | undefined, format?: (v: string | number) => string) {
  if (value == null || value === "") return "—";
  if (format) return format(value);
  return String(value);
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
