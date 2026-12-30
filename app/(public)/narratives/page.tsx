"use client";
import { MetricScopes } from "@/components/metric-scope";
import Link from "next/link";
import { useNarratives } from "@/hooks/use-api";
import { NarrativeNav } from "@/components/discovery-nav";
import { QueryStatus } from "@/components/public-query-state";
import { THEME_NARRATIVES } from "@/lib/product/catalog";
import { formatPercent, formatUsd } from "@/lib/format";

export default function NarrativesPage() {
  const query = useNarratives();
  const rows = query.data?.narratives ?? [];
  const themes = [...THEME_NARRATIVES.map(t => ({ slug: t.narrativeSlug ?? t.id, name: t.label, description: t.blurb })), ...rows.filter(n => !THEME_NARRATIVES.some(t => t.narrativeSlug === n.slug))];
  return <div className="space-y-6">
    <div><p className="kicker">Themes</p><h1 className="text-2xl font-semibold">Narratives</h1><p className="text-sm text-muted-foreground">Themes describe market membership. They are not on-chain assets.</p></div>
    <NarrativeNav />
    <QueryStatus view={query.view} label="Narrative data" retry={query.retry} />
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{themes.map(t => {
      const n = rows.find(n => n.slug === t.slug);
      return <div key={t.slug} className="min-w-0 space-y-3 rounded-md border bg-card p-4"><Link href={`/narratives/${t.slug}`} className="block min-w-0 space-y-3">
        <h2 className="text-lg font-semibold">{t.name}</h2><p className="text-xs text-muted-foreground">{t.description}</p>
        <p>{n?.marketCount ?? "—"} markets</p>
        <p>Pair index 24h: {n?.index24h == null ? "—" : formatPercent(n.index24h, 1)}</p>
        <p className="text-xs">Volume: {n ? formatUsd(n.volume24hUsd) : "—"} · Liquidity: {n ? formatUsd(n.liquidityUsd) : "—"}</p>
        {!n ? <p className="text-xs text-muted-foreground">Membership and metrics are unavailable.</p> : <ul className="text-xs">{n.topMarkets.map(m => <li key={m.pairId}>{m.base.symbol}/{m.quote.symbol} · {m.change24h == null ? "—" : formatPercent(m.change24h, 1)}</li>)}</ul>}
        {n && n.marketCount > 0 && n.index24h == null ? <p className="text-xs">Return history is incomplete; an index cannot be computed.</p> : null}
      </Link>
        {n ? <MetricScopes metrics={n.metrics} /> : null}
      </div>;
    })}</div>
  </div>;
}
