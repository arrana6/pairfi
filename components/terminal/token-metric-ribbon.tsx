"use client";

import type { ReactNode } from "react";
import { compactPriceParts, formatCompactPrice } from "@/lib/terminal/compact-price";
import { formatDuration, type MetricStatus, type TokenMetric, type TokenMetricPrice, type TokenMetricsModel } from "@/lib/terminal/token-metrics";
import { formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";

const STATUS_LABEL: Record<MetricStatus, string> = {
  verified: "Verified",
  derived: "Derived",
  estimate: "Est.",
  unavailable: "N/A",
};

const STATUS_CLASS: Record<MetricStatus, string> = {
  verified: "text-pf-up",
  derived: "text-pf-accent",
  estimate: "text-pf-warn",
  unavailable: "text-pf-na",
};

export const STATUS_DESCRIPTION: Record<MetricStatus, string> = {
  verified: "Read directly from indexed on-chain data.",
  derived: "Calculated by PairFi from indexed data, with the method shown.",
  estimate: "Uses a conversion that is not independently verified.",
  unavailable: "Cannot be verified from the data PairFi holds.",
};

/** Price with subscript zeros for tiny values: 0.0₁₅4263. The full value stays in the title. */
export function PriceText({ price, className }: { price: TokenMetricPrice; className?: string }) {
  const parts = compactPriceParts(price.value);
  const full = price.unit === "usd" ? `$${price.value}` : `${price.value} ${price.symbol ?? ""}`.trim();
  if (!parts) {
    return (
      <span className={cn("font-mono tabular-nums", className)} title={full}>
        {formatCompactPrice(price.value, price.unit, price.symbol)}
      </span>
    );
  }
  return (
    <span className={cn("font-mono tabular-nums", className)} title={full} aria-label={full}>
      {price.unit === "usd" ? "$" : ""}0.0<sub className="relative -bottom-[0.15em] align-baseline text-[0.62em]">{parts.zeros}</sub>
      {parts.digits}
      {price.unit === "quote" && price.symbol ? <span className="ml-1 font-sans text-[0.7em] text-pf-fg-3">{price.symbol}</span> : null}
    </span>
  );
}

export function MetricStatusBadge({ status, stale }: { status: MetricStatus; stale?: boolean }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      <span className={cn("text-[9px] font-semibold uppercase leading-none tracking-[0.08em]", STATUS_CLASS[status])}>{STATUS_LABEL[status]}</span>
      {stale && status !== "unavailable" ? (
        <span className="text-[9px] font-semibold uppercase leading-none tracking-[0.08em] text-pf-warn">Stale</span>
      ) : null}
    </span>
  );
}

function Tile({ metric, children, className }: { metric: TokenMetric; children?: ReactNode; className?: string }) {
  const missing = metric.status === "unavailable";
  return (
    <div
      className={cn("flex min-w-0 flex-col gap-0.5 px-2.5 py-2", className)}
      title={metric.basis}
      data-metric={metric.id}
      data-metric-status={metric.status}
      data-metric-stale={metric.stale ? "true" : "false"}
    >
      <div className="flex min-w-0 items-center justify-between gap-1">
        <span className="pf-t-micro truncate uppercase tracking-[0.08em] text-pf-fg-3">{metric.label}</span>
        <MetricStatusBadge status={metric.status} stale={metric.stale} />
      </div>
      {missing ? (
        <span className="pf-t-sm truncate text-pf-na">Unavailable</span>
      ) : metric.price ? (
        <PriceText price={metric.price} className="pf-t-base truncate text-pf-fg-1" />
      ) : (
        <span
          className={cn(
            "truncate font-mono pf-t-base font-medium tabular-nums",
            metric.tone === "up" ? "text-pf-up" : metric.tone === "down" ? "text-pf-down" : "text-pf-fg-1",
          )}
        >
          {metric.value}
        </span>
      )}
      {children}
      {!missing && metric.sub ? <span className="pf-t-micro truncate text-pf-fg-3">{metric.sub}</span> : null}
      {missing ? <span className="pf-t-micro line-clamp-2 text-pf-fg-3">{metric.basis}</span> : null}
    </div>
  );
}

function ChangeCellMini({ metric }: { metric: TokenMetric }) {
  const missing = metric.status === "unavailable";
  return (
    <div className="flex min-w-0 flex-col items-center gap-0.5 px-1 py-2" title={metric.basis} data-metric={metric.id} data-metric-status={metric.status}>
      <span className="pf-t-micro uppercase tracking-[0.08em] text-pf-fg-3">{metric.label}</span>
      <span
        className={cn(
          "max-w-full truncate font-mono pf-t-sm font-medium tabular-nums",
          missing ? "text-pf-na" : metric.tone === "up" ? "text-pf-up" : metric.tone === "down" ? "text-pf-down" : "text-pf-fg-2",
        )}
      >
        {missing ? "—" : metric.value}
      </span>
    </div>
  );
}

export function BuySellBar({ buys, sells }: { buys: number; sells: number }) {
  const total = buys + sells;
  if (total <= 0) return null;
  const buyPct = Math.round((buys / total) * 100);
  return (
    <div className="mt-0.5 flex min-w-0 flex-col gap-0.5" aria-label={`${buys} buys, ${sells} sells`}>
      <div className="flex h-1 w-full overflow-hidden rounded-full bg-pf-ink-3">
        <span className="h-full bg-pf-up" style={{ width: `${buyPct}%` }} />
        <span className="h-full flex-1 bg-pf-down" />
      </div>
      <span className="pf-t-micro font-mono tabular-nums text-pf-fg-3">
        <span className="text-pf-up">{formatCount(buys)}B</span> / <span className="text-pf-down">{formatCount(sells)}S</span>
      </span>
    </div>
  );
}

/**
 * Price hero and market statistics for one pool. Every tile states whether it is verified, derived,
 * an estimate or unavailable, and carries its basis in the tooltip (the full ledger lives in the
 * Data ledger tab).
 */
export function TokenMetricRibbon({ model, className }: { model: TokenMetricsModel; className?: string }) {
  const obs = model.observation;
  const obsAge = formatDuration(obs.ageSeconds);
  const obsLabel =
    obs.source === "swap"
      ? "Last indexed trade"
      : obs.source === "candle"
        ? "Last indexed candle"
        : obs.source === "initialize"
          ? "Initialization price · pool created"
          : "No price observed";
  return (
    <section
      className={cn("grid min-w-0 border border-pf-line bg-pf-ink-1 lg:grid-cols-[minmax(15rem,19rem)_minmax(13rem,15rem)_minmax(0,1fr)]", className)}
      aria-label="Market price and statistics"
      data-token-metrics="true"
    >
      <div className="flex min-w-0 flex-col justify-center gap-1 border-b border-pf-line px-3 py-2.5 lg:border-b-0 lg:border-r" data-metric="price" data-metric-status={model.price.status} title={model.price.basis}>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="pf-t-micro uppercase tracking-[0.08em] text-pf-fg-3">Indexed price</span>
          <MetricStatusBadge status={model.price.status} stale={model.price.stale} />
        </div>
        {model.price.price ? (
          <PriceText price={model.price.price} className="pf-t-xl block min-w-0 truncate font-semibold text-pf-fg-1" />
        ) : (
          <span className="pf-t-lg text-pf-na">No price indexed</span>
        )}
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 pf-t-xs text-pf-fg-2" title={model.priceUsd.basis}>
          {model.priceUsd.price ? (
            <>
              <span className="text-pf-fg-3">≈</span>
              <PriceText price={model.priceUsd.price} />
              <MetricStatusBadge status={model.priceUsd.status} />
            </>
          ) : (
            <span className="text-pf-fg-3">USD unavailable</span>
          )}
        </div>
        <p className="pf-t-micro m-0 flex min-w-0 items-center gap-1.5 text-pf-fg-3" data-price-observed={obs.at ?? ""}>
          <span className={cn("inline-block size-1.5 shrink-0 rounded-full", obs.stale ? "bg-pf-warn" : "bg-pf-up")} aria-hidden />
          <span className="truncate">
            {obsLabel}
            {obsAge && obs.source ? ` ${obsAge} ago` : ""}
            {obs.at && obs.source ? ` · ${new Date(obs.at).toISOString().slice(5, 16).replace("T", " ")} UTC` : ""}
          </span>
        </p>
      </div>

      <div className="grid min-w-0 grid-cols-4 divide-x divide-pf-line border-b border-pf-line lg:border-b-0 lg:border-r" role="group" aria-label="Price change by window">
        <ChangeCellMini metric={model.change5m} />
        <ChangeCellMini metric={model.change1h} />
        <ChangeCellMini metric={model.change6h} />
        <ChangeCellMini metric={model.change24h} />
      </div>

      <div className="grid min-w-0 grid-cols-2 divide-pf-line sm:grid-cols-3 xl:grid-cols-6 [&>*]:border-pf-line [&>*]:border-b xl:[&>*]:border-b-0 [&>*:not(:last-child)]:border-r">
        <Tile metric={model.rangeChange} />
        <Tile metric={model.liquidity} />
        <Tile metric={model.volume} />
        <Tile metric={model.txns}>{model.buySell ? <BuySellBar buys={model.buySell.buys} sells={model.buySell.sells} /> : null}</Tile>
        <Tile metric={model.poolAge} />
        <Tile metric={model.fdv} />
      </div>
    </section>
  );
}

/** Every metric with its status and basis, for the Data ledger tab. */
export function MetricLedger({ model }: { model: TokenMetricsModel }) {
  const rows: TokenMetric[] = [
    model.price, model.priceUsd, model.change5m, model.change1h, model.change6h, model.change24h,
    model.rangeChange, model.liquidity, model.volume, model.txns, model.poolAge, model.fdv, model.fee,
  ];
  return (
    <div className="space-y-3" data-metric-ledger="true">
      <dl className="grid gap-x-4 gap-y-1 pf-t-xs sm:grid-cols-2 lg:grid-cols-4">
        {(Object.keys(STATUS_LABEL) as MetricStatus[]).map((status) => (
          <div key={status} className="flex items-baseline gap-2">
            <dt><MetricStatusBadge status={status} /></dt>
            <dd className="m-0 text-pf-fg-3">{STATUS_DESCRIPTION[status]}</dd>
          </div>
        ))}
      </dl>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] border-collapse pf-t-xs">
          <thead>
            <tr className="border-b border-pf-line text-left pf-t-micro uppercase tracking-wider text-pf-fg-3">
              <th className="px-2 py-2 font-medium">Metric</th>
              <th className="px-2 py-2 font-medium">Value</th>
              <th className="px-2 py-2 font-medium">Status</th>
              <th className="px-2 py-2 font-medium">Basis</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-pf-line align-top last:border-0">
                <th scope="row" className="whitespace-nowrap px-2 py-2 text-left font-medium text-pf-fg-1">{row.label}</th>
                <td className="whitespace-nowrap px-2 py-2 font-mono tabular-nums text-pf-fg-1">
                  {row.status === "unavailable" ? <span className="text-pf-na">—</span> : row.price ? <PriceText price={row.price} /> : row.value}
                  {row.sub && row.status !== "unavailable" ? <span className="ml-1 font-sans text-pf-fg-3">{row.sub}</span> : null}
                </td>
                <td className="whitespace-nowrap px-2 py-2"><MetricStatusBadge status={row.status} stale={row.stale} /></td>
                <td className="px-2 py-2 text-pf-fg-2">{row.basis}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
