"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { EmptyState, LoadingRows, MetricValue, TerminalSurface, UnavailableState } from "@/components/terminal-ui";
import { TERMINAL_HOME_HREF } from "@/components/terminal-ui/market-source";
import { CompareChartLoading, CompareChartMissing } from "@/components/terminal/compare-chart-gate";
import { DiscoveryMarketChart } from "@/components/discovery/discovery-chart";
import { ApiError, useDiscoveryMarket, useDiscoverySearch, type DiscoveryMarketRow } from "@/hooks/use-api";
import { discoveryCompareHref, parseCompareKeys } from "@/lib/terminal/compare";
import { discoveryAssetHref, discoveryMarketHref, parseMarketKey } from "@/lib/terminal/market-ref";
import { screenerRowTokenHref, screenerTokenAddress, screenerTokenHref } from "@/lib/terminal/screener-token-search";
import { formatUsd } from "@/lib/format";
import { presentPoolDex } from "@/lib/terminal/asset-detail-model";

const FOCUS_RING =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent";

type Cell = { text: string | null; reason: string | null; numeric: number | null };

function numeric(value: string | number | null | undefined): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function money(value: string | null | undefined, reason: string): Cell {
  const n = numeric(value);
  return n == null ? { text: null, reason, numeric: null } : { text: formatUsd(value), reason: null, numeric: n };
}

function count(value: number | null | undefined, covered: boolean, reason: string): Cell {
  if (!covered || value == null) return { text: null, reason, numeric: null };
  return { text: String(value), reason: null, numeric: value };
}

function cellsFor(market: DiscoveryMarketRow | undefined, loading: boolean, error: boolean): Cell[] {
  if (loading) return Array.from({ length: 9 }, () => ({ text: null, reason: "Loading indexed market.", numeric: null }));
  if (!market) return Array.from({ length: 9 }, () => ({ text: null, reason: error ? "Market could not be loaded." : "Indexed market was not returned.", numeric: null }));
  const covered24 = market.metricsCoverage === "complete";
  const h1 = market.windows?.h1;
  const m5 = market.windows?.m5;
  const h1Covered = h1?.coverage === "complete";
  const m5Covered = m5?.coverage === "complete";
  const ageHours = Number.isFinite(Date.parse(market.createdAt))
    ? (Date.now() - Date.parse(market.createdAt)) / 3_600_000
    : null;
  return [
    money(market.priceUsd, "No indexed USD price."),
    money(market.liquidityUsd, "Liquidity USD is not available from indexed state."),
    covered24 ? money(market.volume24hUsd, "24h USD volume is incomplete for this quote or window.") : { text: null, reason: "24h volume withheld until metric coverage is complete.", numeric: null },
    m5Covered ? money(m5?.volumeUsd, m5?.volumeUsdReason ?? "5m USD volume unavailable.") : { text: null, reason: m5?.reason ?? "5m window coverage is incomplete.", numeric: null },
    h1Covered ? money(h1?.volumeUsd, h1?.volumeUsdReason ?? "1h USD volume unavailable.") : { text: null, reason: h1?.reason ?? "1h window coverage is incomplete.", numeric: null },
    count(h1?.trades, h1Covered, h1?.reason ?? "1h trades withheld until coverage is complete."),
    count(h1?.buys, h1Covered, h1?.reason ?? "1h buys withheld until coverage is complete."),
    count(h1?.sells, h1Covered, h1?.reason ?? "1h sells withheld until coverage is complete."),
    ageHours == null ? { text: null, reason: "Created time is unknown.", numeric: null } : { text: `${ageHours.toFixed(1)}h`, reason: null, numeric: ageHours },
  ];
}

const LABELS = ["Price USD", "Liquidity USD", "Volume 24h USD", "Volume 5m USD", "Volume 1h USD", "Trades 1h", "Buys 1h", "Sells 1h", "Age"];

function useSlot(marketKey: string | undefined) {
  const ref = marketKey ? parseMarketKey(marketKey) : null;
  const query = useDiscoveryMarket(ref ? String(ref.chainId) : undefined, ref?.venueId, ref?.poolId);
  return { ref, query };
}

/** Chart candles only after the compared market itself is indexed. A missing market is not an empty pool. */
export function CompareChartSlot({
  chainId,
  venueId,
  poolId,
  quoteSymbol,
  market,
  loading,
  notFound,
  onRetry,
}: {
  chainId: string;
  venueId: string;
  poolId: string;
  quoteSymbol: string;
  market: DiscoveryMarketRow | undefined;
  loading: boolean;
  notFound: boolean;
  onRetry: () => void;
}) {
  if (loading && !market) {
    return <CompareChartLoading />;
  }
  if (!market) {
    return <CompareChartMissing notFound={notFound} onRetry={onRetry} />;
  }
  return (
    <DiscoveryMarketChart
      chainId={chainId}
      venueId={venueId}
      poolId={poolId}
      quoteSymbol={quoteSymbol}
      lockedInterval="1h"
      className="min-w-0"
    />
  );
}

export function MarketCompare({ keys }: { keys: string[] }) {
  const router = useRouter();
  const [draft, setDraft] = useState("");
  const search = useDiscoverySearch(draft.trim());
  const tokenHref = screenerTokenHref(draft);
  const a = useSlot(keys[0]);
  const b = useSlot(keys[1]);
  const c = useSlot(keys[2]);
  const d = useSlot(keys[3]);
  const slots = [a, b, c, d].slice(0, Math.max(keys.length, 0));
  const columns = slots.map((slot) => cellsFor(slot.query.data?.market, slot.query.isLoading && !slot.query.data, Boolean(slot.query.isError && !slot.query.data?.market)));
  const missing = slots
    .filter((slot) => slot.ref && !slot.query.isLoading && !slot.query.data?.market)
    .map((slot) => slot.ref?.marketKey)
    .filter((key): key is string => Boolean(key));
  const stale = slots.filter((slot) => slot.ref && slot.query.isError && slot.query.data?.market);

  const addKey = (marketKey: string) => {
    const next = parseCompareKeys([...keys, marketKey].join(","));
    router.push(discoveryCompareHref(next));
  };
  const removeKey = (marketKey: string) => {
    router.push(discoveryCompareHref(keys.filter((key) => key !== marketKey)));
  };

  return (
    <TerminalSurface className="mx-auto flex w-full max-w-[var(--pf-shell-max,1400px)] flex-col gap-4 px-3 py-4 md:px-4">
      <nav className="flex flex-wrap items-center gap-3 pf-t-xs text-pf-fg-3" aria-label="Compare navigation">
        <Link href={TERMINAL_HOME_HREF} className={`text-pf-accent hover:underline ${FOCUS_RING}`}>← Markets</Link>
        <Link href="/discovery" className={`text-pf-fg-2 hover:underline ${FOCUS_RING}`}>Screener</Link>
      </nav>
      <header className="border-b border-pf-line pb-3">
        <h1 className="pf-t-xl m-0 font-semibold text-pf-fg-1">Compare markets</h1>
        <p className="pf-t-sm m-0 max-w-[68ch] text-pf-fg-2">
          Discovery markets on chain 4663, compared with the same windows as the screener. A dash means that metric is missing for that market. Deltas appear only when both the first market and that column have the metric.
        </p>
      </header>

      <form
        className="flex min-w-0 flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const token = screenerTokenAddress(draft);
          if (token) {
            router.push(discoveryAssetHref(token));
            return;
          }
          const ref = parseMarketKey(draft.trim());
          if (ref) addKey(ref.marketKey);
        }}
      >
        <label className="sr-only" htmlFor="compare-search">Search markets to compare</label>
        <input
          id="compare-search"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Symbol, contract, pool address, or market key"
          className="h-8 min-w-0 flex-1 basis-[16rem] rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2.5 pf-t-sm text-pf-fg-1 focus-visible:border-pf-accent"
        />
        <button type="submit" className="h-8 rounded-[var(--pf-radius)] border border-pf-line px-2.5 pf-t-xs text-pf-fg-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
          {tokenHref ? "Open token" : "Add key"}
        </button>
      </form>
      {tokenHref ? (
        <p role="status" className="pf-t-sm m-0 text-pf-fg-2">
          Contract search.{" "}
          <Link href={tokenHref} className={`text-pf-accent underline-offset-2 hover:underline ${FOCUS_RING}`}>
            Open token detail
          </Link>
          . Comparison still uses indexed pools. Missing metrics stay blank.
        </p>
      ) : null}
      {draft.trim() && search.isLoading && !search.data ? <LoadingRows rows={3} label="Searching markets" caption="Searching indexed markets. No markets are filled in while this waits." /> : null}
      {draft.trim() && search.data?.markets?.length ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {search.data.markets.slice(0, 8).map((market) => {
            const marketTokenHref = screenerRowTokenHref(market.base.address);
            const marketQuoteHref = screenerRowTokenHref(market.quote.address);
            return (
              <li key={market.marketKey} className="flex min-w-0 flex-wrap items-center gap-3">
                <button type="button" onClick={() => addKey(market.marketKey)} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
                  Add {market.pair} · {presentPoolDex(market)}
                </button>
                <Link
                  href={discoveryMarketHref(market)}
                  aria-label={`${market.pair}, open market`}
                  className="pf-t-xs text-pf-fg-2 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
                >
                  Open pool
                </Link>
                {marketTokenHref ? (
                  <Link
                    href={marketTokenHref}
                    aria-label={`Open ${market.base.symbol ?? "token"} token detail`}
                    className="pf-t-xs text-pf-fg-2 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
                  >
                    {market.base.symbol?.trim() || "Token"}
                  </Link>
                ) : null}
                {marketQuoteHref ? (
                  <Link
                    href={marketQuoteHref}
                    aria-label={`Open ${market.quote.symbol ?? "quote"} quote token detail`}
                    className="pf-t-xs text-pf-fg-2 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
                  >
                    {market.quote.symbol?.trim() || "Quote"}
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : draft.trim() && search.isError && !search.data ? (
        <UnavailableState
          title="Search unavailable"
          description="No markets were invented. Try the symbol or pool address again."
          compact
          retry={
            <button type="button" onClick={() => void search.refetch()} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
              Retry
            </button>
          }
        />
      ) : draft.trim() && !search.isLoading && search.data?.queryStatus === "invalid_address" ? (
        <EmptyState title="That address or pool id is not valid" description="Nothing was added to this comparison." compact />
      ) : draft.trim() && !search.isLoading && search.data ? (
        <EmptyState
          title="No matching markets"
          description="Search only returns indexed Discovery markets."
          compact
          action={
            tokenHref ? (
              <Link href={tokenHref} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
                Open token detail
              </Link>
            ) : undefined
          }
        />
      ) : null}

      {draft.trim() && search.isError && search.data ? (
        <p role="alert" className="pf-t-xs m-0 flex min-w-0 flex-wrap items-center gap-2 text-pf-fg-2">
          <span>Could not refresh search. Showing the last indexed read. No markets were invented.</span>
          <button type="button" onClick={() => void search.refetch()} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
            Retry
          </button>
        </p>
      ) : null}

      {missing.length > 0 ? (
        <div role="status" className="flex min-w-0 flex-wrap items-center gap-3">
          <p className="pf-t-sm m-0 text-pf-fg-2">Missing: {missing.join(", ")}</p>
          <button
            type="button"
            onClick={() => {
              for (const slot of slots) {
                if (slot.ref && !slot.query.data?.market) void slot.query.refetch();
              }
            }}
            className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
          >
            Retry
          </button>
        </div>
      ) : null}
      {stale.length > 0 ? (
        <p role="alert" className="pf-t-xs m-0 flex min-w-0 flex-wrap items-center gap-2 text-pf-fg-2">
          <span>Could not refresh compared markets. Showing the last indexed read. No figures were filled in.</span>
          <button
            type="button"
            onClick={() => {
              for (const slot of stale) void slot.query.refetch();
            }}
            className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
          >
            Retry
          </button>
        </p>
      ) : null}

      {keys.length < 2 ? (
        <EmptyState
          title="Pick at least two markets"
          description="Select Compare on the screener, or search for a second Discovery market above."
          action={
            <Link href="/discovery" className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
              Open Screener
            </Link>
          }
        />
      ) : (
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full min-w-0 border-collapse pf-t-sm">
            <caption className="sr-only">Discovery market comparison</caption>
            <thead>
              <tr>
                <th scope="col" className="border-b border-pf-line px-2 py-2 text-left font-medium text-pf-fg-3">Metric</th>
                {slots.map((slot) => {
                  const market = slot.query.data?.market;
                  const href = slot.ref ? discoveryMarketHref(slot.ref) : TERMINAL_HOME_HREF;
                  const marketTokenHref = screenerRowTokenHref(market?.base.address);
                  const marketQuoteHref = screenerRowTokenHref(market?.quote.address);
                  return (
                    <th key={slot.ref?.marketKey} scope="col" className="border-b border-pf-line px-2 py-2 text-left font-medium text-pf-fg-1">
                      <Link href={href} className={`break-all hover:underline ${FOCUS_RING}`}>{market?.pair ?? slot.ref?.marketKey}</Link>
                      <span className="mt-1 block pf-t-xs font-normal text-pf-fg-3">{slot.ref ? presentPoolDex({ venueId: slot.ref.venueId, venueName: market?.venueName, classification: market?.classification }) : ""}</span>
                      {marketTokenHref ? (
                        <Link
                          href={marketTokenHref}
                          aria-label={`Open ${market?.base.symbol ?? "token"} token detail`}
                          className="mt-1 block pf-t-xs font-normal text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
                        >
                          {market?.base.symbol?.trim() || "Token"}
                        </Link>
                      ) : null}
                      {marketQuoteHref ? (
                        <Link
                          href={marketQuoteHref}
                          aria-label={`Open ${market?.quote.symbol ?? "quote"} quote token detail`}
                          className="mt-1 block pf-t-xs font-normal text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
                        >
                          {market?.quote.symbol?.trim() || "Quote"}
                        </Link>
                      ) : null}
                      <button type="button" onClick={() => slot.ref && removeKey(slot.ref.marketKey)} aria-label={`Remove ${market?.pair ?? slot.ref?.marketKey ?? "market"}`} className="pf-t-xs text-pf-fg-3 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">Remove</button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {LABELS.map((label, row) => (
                <tr key={label}>
                  <th scope="row" className="border-b border-pf-line px-2 py-2 text-left font-normal text-pf-fg-3">{label}</th>
                  {columns.map((column, index) => {
                    const cell = column[row];
                    const base = columns[0]?.[row];
                    const delta = index > 0 && cell?.numeric != null && base?.numeric != null ? cell.numeric - base.numeric : null;
                    return (
                      <td key={`${label}-${index}`} className="border-b border-pf-line px-2 py-2 align-top">
                        <MetricValue value={cell?.text ?? null} reason={cell?.reason} size="sm" />
                        {delta != null ? (
                          <span className="mt-1 block pf-t-xs text-pf-fg-3">Δ vs first {delta > 0 ? "+" : ""}{Number.isInteger(delta) ? String(delta) : delta.toPrecision(4)}</span>
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {keys.length > 0 ? (
        <div className="grid min-w-0 gap-3 md:grid-cols-2">
          {slots.map((slot) => {
            if (!slot.ref) return null;
            const market = slot.query.data?.market;
            const status = slot.query.error instanceof ApiError ? slot.query.error.status : undefined;
            return (
              <CompareChartSlot
                key={slot.ref.marketKey}
                chainId={String(slot.ref.chainId)}
                venueId={slot.ref.venueId}
                poolId={slot.ref.poolId}
                quoteSymbol={market?.quote.symbol || "quote"}
                market={market}
                loading={slot.query.isLoading}
                notFound={!market && (status === 404 || status === 400)}
                onRetry={() => void slot.query.refetch()}
              />
            );
          })}
        </div>
      ) : null}
    </TerminalSurface>
  );
}
