import type { MetricCoverage } from "@/lib/analytics/coverage";

const labels: Record<string, string> = {
  marketCount: "Markets", assetCount: "Quote assets", volume24hUsd: "Observed 24h volume",
  liquidityUsd: "Valued liquidity", index24h: "24h pair index", topMarkets: "Displayed markets",
};

export function MetricScopes({ metrics }: { metrics?: Record<string, MetricCoverage> }) {
  return <div className="grid gap-2 sm:grid-cols-2">
    {Object.entries(metrics ?? {}).map(([key, metric]) => <div key={key} className="text-xs">
      {labels[key] ?? key}<MetricScope metric={metric} />
    </div>)}
  </div>;
}

export function MetricScope({ metric }: { metric?: MetricCoverage }) {
  if (!metric) return <p className="mt-1 text-xs text-muted-foreground">SOURCE_LIMITED · coverage unavailable</p>;
  return <details className="mt-1 text-xs text-muted-foreground">
    <summary className="cursor-pointer">{metric.classification} · {metric.completeness} · {metric.coverage.included}/{metric.coverage.total ?? "unknown"} covered</summary>
    <p className="mt-1">{metric.source} · {metric.window}. {metric.universe}. {metric.note}</p>
  </details>;
}
