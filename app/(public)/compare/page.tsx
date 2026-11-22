"use client";

import { QueryStatus } from "@/components/public-query-state";
import { Suspense, useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMarket, useMarkets } from "@/hooks/use-api";
import { PairAvatar } from "@/components/token-avatar";
import { MarketStatusBadge } from "@/components/status-badge";
import { isV4Graduated } from "@/lib/product/graduation";
import { formatPercent, formatUsd, trendClass } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Market } from "@/lib/api/types";
import { discoveryCompareHref, parseCompareKeys } from "@/lib/terminal/compare";

export default function ComparePage() {
  return (
    <Suspense>
      <CompareInner />
    </Suspense>
  );
}

function CompareInner() {
  const sp = useSearchParams();
  const router = useRouter();
  const markets = sp.get("markets");
  const a = sp.get("a") ?? "";
  const b = sp.get("b") ?? "";
  const leftQuery = useMarket(markets == null ? a || undefined : undefined);
  const rightQuery = useMarket(markets == null ? b || undefined : undefined);
  const catalogQuery = useMarkets(markets == null ? { sort: "volume" } : undefined);
  useEffect(() => {
    if (markets == null) return;
    // Discovery keys belong on /discovery/compare. Native pair compare stays on a/b.
    router.replace(discoveryCompareHref(parseCompareKeys(markets)));
  }, [markets, router]);
  const left = leftQuery.data;
  const right = rightQuery.data;
  const catalog = catalogQuery.data;
  const picks = catalog?.markets.slice(0, 12) ?? [];
  if (markets != null) return null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Compare pairs</h1>
        <p className="text-sm text-muted-foreground">Side-by-side metrics from the same data layer as Markets. Missing values show as —.</p>
      </div>
      <QueryStatus view={catalogQuery.view} label="Pair choices" retry={catalogQuery.retry} empty="No pair choices in this catalog." />
      <div className="grid gap-3 md:grid-cols-2">
        <Picker label="Pair A" current={a} options={picks} param="a" selected={b} />
        <Picker label="Pair B" current={b} options={picks} param="b" selected={a} />
      </div>
      {a && b && (leftQuery.view.state !== "SUCCESS_DATA" || rightQuery.view.state !== "SUCCESS_DATA") ? <p role="status">Partial comparison: each side has independent availability and freshness.</p> : null}
      <div className="grid gap-3 md:grid-cols-2">
        {[[a, leftQuery, "A"], [b, rightQuery, "B"]].map(([id, item, label]) => {
          const q = item as typeof leftQuery;
          return <section key={String(label)} className="min-w-0 space-y-2">
            {id ? <><p className="break-all text-xs">Selected pair {String(label)}: {String(id)}</p><QueryStatus view={q.view} label={`Pair ${String(label)} data`} retry={q.retry} /><Link className="text-sm text-primary" href={label === "A" ? `/compare?b=${encodeURIComponent(b)}` : `/compare?a=${encodeURIComponent(a)}`}>Clear / replace selection</Link>{q.data ? <Side market={q.data.market} empty="" /> : null}</> : <Side empty={`Select pair ${String(label)}.`} />}
          </section>;
        })}
      </div>
      {left?.market && right?.market && leftQuery.view.state === "SUCCESS_DATA" && rightQuery.view.state === "SUCCESS_DATA" ? <Delta left={left.market} right={right.market} /> : a && b ? <p>Difference (A − B): —. Both operands need current, complete data in the same window.</p> : null}

    </div>
  );
}

function Picker({ label, current, options, param, selected }: { label: string; current: string; options: Market[]; param: string; selected: string }) {
  return (
    <div className="rounded-md border bg-card p-3">
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {options.map((m) => {
          const href = param === "a" ? `/compare?a=${m.pairId}${selected ? `&b=${selected}` : ""}` : `/compare?a=${selected}&b=${m.pairId}`;
          return (
            <Link key={m.pairId} href={href} className={cn("rounded border px-2 py-1 text-xs hover:bg-muted", current === m.pairId && "border-primary bg-primary/10")}>
              {m.base.symbol}/{m.quote.symbol}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function Side({ market: m, empty }: { market?: Market; empty: string }) {
  if (!m) return <div className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">{empty}</div>;
  return (
    <div className="rounded-md border bg-card p-4">
      <Link href={`/pairs/${m.pairId}`} className="flex items-center gap-3 hover:underline">
        <PairAvatar base={m.base.symbol} quote={m.quote.symbol} baseLogo={m.base.logoUrl} size={36} />
        <div>
          <h2 className="font-semibold">
            {m.base.symbol} / {m.quote.symbol}
          </h2>
          <p className="text-xs text-muted-foreground">{m.base.name}</p>
        </div>
        <MarketStatusBadge market={m} />
      </Link>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <KV k="Price" v={formatUsd(m.priceUsd, false)} />
        <KV k="24h" v={<span className={trendClass(m.change24h)}>{m.change24h === null ? "—" : formatPercent(m.change24h, 2)}</span>} />
        <KV k="Relative 24h" v={<span className={trendClass(m.relative24h)}>{m.relative24h === null ? "—" : formatPercent(m.relative24h, 2)}</span>} />
        <KV k="Volume 24h" v={formatUsd(m.volume24hUsd)} />
        <KV k="Liquidity" v={formatUsd(m.liquidityUsd)} />
        <KV k="FDV" v={formatUsd(m.marketCapUsd)} />
        <KV k="Health" v={`${m.health}/100`} />
        <KV k="Venue" v={isV4Graduated(m) ? "Uniswap V4" : m.dex ?? (m.dataSource === "live" ? "AMM" : "PairFi")} />
      </dl>
    </div>
  );
}

function Delta({ left, right }: { left: Market; right: Market }) {
  const rows = useMemo(
    () => [
      { k: "24h return", a: left.change24h, b: right.change24h, pct: true },
      { k: "Relative 24h", a: left.relative24h, b: right.relative24h, pct: true },
      { k: "Volume 24h", a: num(left.volume24hUsd), b: num(right.volume24hUsd), pct: false },
      { k: "Liquidity", a: num(left.liquidityUsd), b: num(right.liquidityUsd), pct: false },
    ],
    [left, right],
  );
  return (
    <div className="rounded-md border bg-card p-4">
      <h3 className="text-sm font-semibold">Difference (A − B)</h3>
      <ul className="mt-2 grid gap-2 text-sm md:grid-cols-4">
        {rows.map((r) => {
          if (r.a === null || r.b === null) return (
            <li key={r.k}>
              <p className="text-xs text-muted-foreground">{r.k}</p>
              <p>—</p>
            </li>
          );
          const d = r.a - r.b;
          return (
            <li key={r.k}>
              <p className="text-xs text-muted-foreground">{r.k}</p>
              <p className={cn("tabular font-medium", trendClass(d))}>{r.pct ? formatPercent(d, 2) : formatUsd(d)}</p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function num(v: string | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function KV({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">{k}</dt>
      <dd className="tabular mt-0.5">{v}</dd>
    </div>
  );
}
