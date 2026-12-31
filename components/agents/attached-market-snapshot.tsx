import type { AttachedMarketSnapshot, MetricRead } from "@/lib/agents/attached-market-read";

export function AttachedMarketSnapshotPanel({
  snapshot,
  caption = "Read-only Discovery figures for the market saved on this agent. Missing or incomplete metrics stay unavailable. This panel does not scan, sign, or start a worker.",
}: {
  snapshot: AttachedMarketSnapshot;
  caption?: string;
}) {
  return (
    <section className="space-y-3 rounded-md border bg-card p-4" data-attached-market-snapshot={snapshot.available ? "available" : "unavailable"}>
      <h2 className="text-sm font-medium">Attached market read</h2>
      <p className="text-sm text-muted-foreground">{caption}</p>
      {!snapshot.available ? (
        <p className="text-sm text-amber-200">{snapshot.reason ?? "Discovery market data is unavailable."}</p>
      ) : (
        <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
          <Fact label="Pair" value={snapshot.pair ?? "Pair label unavailable"} />
          <Fact label="Venue" value={snapshot.venueId ?? "Venue unavailable"} />
          <Fact label="Coverage" value={snapshot.metricsCoverage} />
          <Fact label="Metrics as of" value={snapshot.metricsAsOf ?? "Not reported"} />
          <Metric label="USD price" metric={snapshot.priceUsd} />
          <Metric label="USD liquidity" metric={snapshot.liquidityUsd} />
          <Metric label="24h USD volume" metric={snapshot.volume24hUsd} />
          <Metric label="24h trades" metric={snapshot.trades24h} />
          <Metric label="24h buys" metric={snapshot.buys24h} />
          <Metric label="24h sells" metric={snapshot.sells24h} />
        </dl>
      )}
    </section>
  );
}

function Metric({ label, metric }: { label: string; metric: MetricRead }) {
  return <Fact label={label} value={metric.kind === "value" ? metric.value : metric.reason} />;
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}
