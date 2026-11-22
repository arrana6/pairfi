"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { QueryStatus } from "@/components/public-query-state";
import { parseNativeFilters, changeNativeFilter, type NativeFilters, type FilterError } from "@/lib/home/filters";
import { REGISTRY_CATEGORIES } from "@/lib/product/catalog";
import { useHomeMarkets, type HomeMarketRow } from "@/hooks/use-api";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCount, formatPercent, formatQuotePrice, formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

export function HomeMarkets() {
  const sp = useSearchParams();
  const router = useRouter();
  let filters: NativeFilters = { offset: 0, limit: 25 };
  let problem: FilterError | undefined;
  try { filters = parseNativeFilters(new URLSearchParams(sp)); } catch (e) { problem = e as FilterError; }
  const { offset, limit } = filters;
  const query = useHomeMarkets(filters, !problem);
  const { data, view } = query;
  const rows = data?.markets ?? [];
  const change = (key: string, value?: string) => router.push(changeNativeFilter(new URLSearchParams(sp), key, value), { scroll: false });
  const clear = () => { const next = new URLSearchParams(sp); next.delete("type"); next.delete("creator"); next.delete("offset"); router.push(`/markets?${next}`); };

  return (
    <section id="pairfi-markets" className="space-y-4">
      <div>
        <p className="kicker text-primary">Markets</p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight">PAIRFI MARKETS</h2>
        <p className="mt-1 text-sm text-muted-foreground">PairFi-native markets launched on PairFi. Bonding curve, graduation, and the same token after the pool opens.</p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">Category<select aria-label="Category" className="ml-2 rounded border bg-background p-2" value={filters.type ?? ""} onChange={e => change("type", e.target.value)}><option value="">All categories</option>{REGISTRY_CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
        <form className="flex min-w-0 flex-wrap gap-2" onSubmit={e => { e.preventDefault(); const value = String(new FormData(e.currentTarget).get("creator") ?? ""); change("creator", value); }}>
          <label className="min-w-0 text-sm">Creator<input key={sp.get("creator") ?? ""} name="creator" aria-label="Creator address" defaultValue={sp.get("creator") ?? ""} className="ml-2 max-w-full rounded border bg-background p-2" placeholder="0x…" /></label><button type="submit" className="rounded border px-3">Apply</button>
        </form>
        <label className="text-sm">Page size<select aria-label="Page size" className="ml-2 rounded border bg-background p-2" value={limit} onChange={e => change("limit", e.target.value)}>{[10,25,50,...(![10,25,50].includes(limit) ? [limit] : [])].map(n => <option key={n}>{n}</option>)}</select></label>
      </div>
      {filters.type ? <button type="button" className="rounded border p-2 text-sm" onClick={() => change("type")}>Category: {filters.type} · Remove</button> : null}
      {filters.creator ? <div className="break-all text-sm" title={filters.creator}>Creator: {filters.creator} <button type="button" className="min-h-10 text-primary" onClick={() => change("creator")}>Remove creator</button></div> : null}
      {problem ? <div role="alert" className="rounded border p-3">{problem.message}: {problem.field}. <button type="button" className="min-h-10 text-primary" onClick={() => change(problem.field)}>Remove filter</button></div> : <>
        <QueryStatus view={view} label="PairFi markets" retry={query.retry} empty={data?.count == null ? "Matching total unavailable." : data.count ? "No markets on this page." : "No PairFi markets match these filters."} />
        {view.state === "LOADING" ? <HomeMarketList loading /> : data && rows.length ? <HomeMarketList rows={rows} /> : null}
        {data && view.empty && data.count != null && data.count > 0 ? <button type="button" onClick={() => change("offset", "0")}>First page</button> : null}
        {(filters.type || filters.creator) ? <button type="button" className="min-h-10 text-primary" onClick={clear}>Clear filters</button> : null}
        {data && (offset > 0 || data.nextOffset != null) ? <div className="flex items-center justify-between text-sm">
          <button type="button" disabled={offset === 0} onClick={() => change("offset", String(Math.max(0, offset - limit)))} className="min-h-10 text-primary disabled:text-muted-foreground">Previous</button>
          <p className="text-xs text-muted-foreground">{data.count == null ? "Matching total unavailable" : `${data.count} matching markets`}</p>
          <button type="button" disabled={data.nextOffset == null} onClick={() => change("offset", String(data.nextOffset))} className="min-h-10 text-primary disabled:text-muted-foreground">Next</button>
        </div> : null}
      </>}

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
              <th className="text-right">24H</th>
              <th className="text-right">Liquidity</th>
              <th className="text-right">Vol 24H</th>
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
              <Stat k="24H" v={dash(m.change24hPct, (value) => formatPercent(value))} className={changeClass(m.change24hPct)} />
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
