import Link from "next/link";
import type { DiscoveryCatalogPreview, DiscoveryCatalogRow } from "@/lib/agents/discovery-catalog-read";
import type { MetricRead } from "@/lib/agents/attached-market-read";

export function DiscoveryCatalogPreviewPanel({ preview }: { preview: DiscoveryCatalogPreview }) {
  return (
    <section className="space-y-3" aria-labelledby="discovery-catalog-preview" data-discovery-catalog={preview.available ? "available" : "unavailable"}>
      <div className="max-w-3xl">
        <h2 id="discovery-catalog-preview" className="kicker">
          Discovery catalog read
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Newest Discovery markets this host can read. Missing or incomplete metrics stay unavailable. This list is
          not a hunter scan, does not start a worker, and does not invent figures.
        </p>
      </div>
      {!preview.available ? (
        <p className="rounded-md border bg-card px-3 py-2 text-sm text-amber-200">{preview.reason ?? "Discovery catalog data is unavailable."}</p>
      ) : preview.markets.length === 0 ? (
        <p className="rounded-md border bg-card px-3 py-2 text-sm text-muted-foreground">{preview.reason ?? "Discovery returned no markets. No catalog rows are invented."}</p>
      ) : (
        <div className="space-y-3">
          {preview.rankingReason ? <p className="text-xs text-amber-200">{preview.rankingReason}</p> : null}
          <ul className="space-y-3">
            {preview.markets.map((market) => (
              <CatalogRow key={market.marketKey} market={market} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function CatalogRow({ market }: { market: DiscoveryCatalogRow }) {
  return (
    <li className="rounded-md border bg-card p-4" data-discovery-market={market.marketKey}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">{market.pair ?? "Pair label unavailable"}</p>
          <p className="text-xs text-muted-foreground">{market.venueId}</p>
        </div>
        <Link className="text-sm text-primary hover:underline" href={market.href}>
          Open market
        </Link>
      </div>
      <dl className="mt-3 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
        <Metric label="USD price" metric={market.priceUsd} />
        <Metric label="USD liquidity" metric={market.liquidityUsd} />
        <Metric label="24h USD volume" metric={market.volume24hUsd} />
        <Metric label="24h trades" metric={market.trades24h} />
        <Fact label="Coverage" value={market.metricsCoverage} />
      </dl>
    </li>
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
