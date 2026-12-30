"use client";
import Link from "next/link";
import { useMarkets, useNarratives } from "@/hooks/use-api";
import { PairCard } from "@/components/pair-card";
import { NarrativeNav } from "@/components/discovery-nav";
import { QueryStatus } from "@/components/public-query-state";
import { formatPercent, formatUsd } from "@/lib/format";
import { MetricScopes } from "@/components/metric-scope";
export function NarrativeDetail({ slug, name, description }: { slug: string; name: string; description: string }) {
  const metrics = useNarratives();
  const members = useMarkets({ narrative: slug, sort: "volume" });
  const n = metrics.data?.narratives.find(n => n.slug === slug);
  return <div className="space-y-6">
    <div><p className="kicker">Narrative · not an on-chain asset</p><h1 className="text-2xl font-semibold">{name} markets</h1><p className="text-sm text-muted-foreground">{description}</p></div>
    <NarrativeNav />
    <p role="status">Metrics and membership load independently. Each region states its coverage.</p>
    <QueryStatus view={metrics.view} label="Narrative data" retry={metrics.retry} />
    {n ? <MetricScopes metrics={n.metrics} /> : null}
    <div className="rounded border p-4">Pair index 24h: {n?.index24h == null ? "—" : formatPercent(n.index24h, 2)}<p>{n?.marketCount ?? "—"} markets · {n ? formatUsd(n.volume24hUsd) : "—"} volume</p>{!n ? <p>Metrics are unavailable for this theme.</p> : null}</div>
    <QueryStatus view={members.view} label="Narrative membership" retry={members.retry} empty="No markets are tagged with this narrative yet." />
    {members.data?.markets.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{members.data.markets.map(m => <PairCard key={m.pairId} market={m} />)}</div> : null}
    <Link className="text-primary" href="/narratives">Browse narratives</Link>
  </div>;
}
