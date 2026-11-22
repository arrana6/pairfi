"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { DiscoveryMarketChart } from "@/components/discovery/discovery-chart";
import { ExplorerLink } from "@/components/explorer-link";
import { ClientTime } from "@/components/client-time";
import { MarketCommandCenter } from "@/components/terminal/market-command";
import {
  ChangeCell,
  FreshnessPill,
  MetricValue,
  PairGlyph,
  Section,
  StatStrip,
  TerminalSurface,
  UnavailableState,
  type Stat,
} from "@/components/terminal-ui";
import { TERMINAL_HOME_HREF } from "@/components/terminal-ui/market-source";
import {
  fetchDiscoverySwaps,
  type DiscoveryMarketDetailResponse,
  type DiscoveryMarketRow,
  type DiscoverySwapRow,
} from "@/hooks/use-api";
import { mulPrice } from "@/lib/discovery/pricing";
import { feeLabel, pairIdentity, tokenAmount } from "@/lib/discovery/terminal";
import type { DiscoveryTerminalWindows, DiscoveryWindowMetrics } from "@/lib/discovery/terminal-metrics";
import { RETAINED_HISTORY_LABEL } from "@/lib/discovery/terminal-chart";
import {
  DEFAULT_LARGE_TRADE_USD,
  LARGE_TRADE_USD_PRESETS,
  coerceLargeTradeUsd,
  filterLargeTrades,
  swapNotionalUsd,
} from "@/lib/discovery/terminal-trades";
import { formatCount, formatDecimalString, formatQuotePrice, formatUsd, shortAddress, timeAgo } from "@/lib/format";
import {
  DISCOVERY_CHAIN_ID,
  discoveryMarketHref,
  marketLinks,
  marketRefFrom,
  type MarketRef,
} from "@/lib/terminal/market-ref";
import { discoveryCompareHref } from "@/lib/terminal/compare";
import { useDiscoveryWatchlist } from "@/components/terminal/use-watchlist";
import {
  V3_LIQUIDITY_USD_LABEL,
  V3_LIQUIDITY_USD_REASON,
  UNKNOWN_LIQUIDITY_USD_REASON,
  WINDOW_COVERAGE_LABEL,
  screenerCoverageNote,
  screenerRowFreshness,
  windowCoverageNote,
} from "@/components/terminal/market-screener-model";
import { cn } from "@/lib/utils";

export type MarketWorkspaceProps = {
  chainId: string;
  venueId: string;
  poolId: string;
  data: DiscoveryMarketDetailResponse;
  onRetry?: () => void;
  className?: string;
};

function formatWindowVolume(window: DiscoveryWindowMetrics | undefined, quoteSymbol: string): {
  value: string | null;
  reason: string | null;
} {
  if (!window) {
    return { value: null, reason: "5m/1h window metrics were not sent for this market." };
  }
  if (window.coverage !== "complete") {
    return { value: null, reason: window.reason ?? `Volume withheld: coverage is ${window.coverage}.` };
  }
  if (window.volumeUsd != null) {
    return { value: formatUsd(window.volumeUsd), reason: null };
  }
  if (window.volumeQuote != null) {
    return { value: `${formatDecimalString(window.volumeQuote)} ${quoteSymbol}`, reason: window.volumeUsdReason ?? null };
  }
  return { value: null, reason: window.reason ?? "Volume unavailable for this window." };
}

function formatWindowCount(
  value: number | null | undefined,
  window: DiscoveryWindowMetrics | undefined,
  label: string,
): { value: string | null; reason: string | null } {
  if (!window) {
    return { value: null, reason: "Window metrics were not sent for this market." };
  }
  if (window.coverage !== "complete") {
    return { value: null, reason: window.reason ?? `${label} withheld: coverage is ${window.coverage}.` };
  }
  if (value == null) {
    return { value: null, reason: window.reason ?? `${label} unavailable.` };
  }
  return { value: formatCount(value), reason: null };
}

function v3PoolContract(m: DiscoveryMarketRow): string | null {
  if (m.poolAddress) return m.poolAddress;
  return /^0x[0-9a-fA-F]{40}$/.test(m.poolId) ? m.poolId : null;
}

function liquidityLabel(m: DiscoveryMarketRow, baseSymbol: string, quoteSymbol: string, venueId: string): {
  value: string | null;
  reason: string | null;
  note: string | null;
} {
  if (m.liquidityUsd != null && String(m.liquidityUsd).trim() !== "") {
    return { value: formatUsd(m.liquidityUsd), reason: null, note: null };
  }
  if (venueId === "uniswap-v3") {
    return { value: null, reason: V3_LIQUIDITY_USD_REASON, note: V3_LIQUIDITY_USD_LABEL };
  }
  if (m.liquidityBase != null && m.liquidityQuote != null) {
    return {
      value: `${formatDecimalString(m.liquidityBase)} ${baseSymbol} + ${formatDecimalString(m.liquidityQuote)} ${quoteSymbol}`,
      reason: null,
      note: "Token amounts, not USD",
    };
  }
  return { value: null, reason: UNKNOWN_LIQUIDITY_USD_REASON, note: null };
}

function priceLabel(m: DiscoveryMarketRow, quoteSymbol: string): string | null {
  if (m.priceUsd != null) return formatUsd(m.priceUsd, false);
  if (m.priceQuote != null) return formatQuotePrice(m.priceQuote, quoteSymbol);
  return null;
}

function buildMarketRef(chainId: string, venueId: string, poolId: string, poolManager?: string | null): MarketRef | null {
  return marketRefFrom({ chainId, venueId, poolId, poolManager });
}

/** Professional Discovery market detail workspace for one pool (chain 4663). */
export function MarketWorkspace({ chainId, venueId, poolId, data, onRetry, className }: MarketWorkspaceProps) {
  const watchlist = useDiscoveryWatchlist();
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const m = data.market;
  const ref = buildMarketRef(chainId, venueId, poolId, m.poolManager) ?? marketRefFrom({
    chainId: DISCOVERY_CHAIN_ID,
    venueId,
    poolId,
    poolManager: m.poolManager,
  });

  if (!ref) {
    return (
      <TerminalSurface className={cn("min-w-0", className)}>
        <UnavailableState
          title="Invalid market identity"
          description="The route parameters are not a well-formed Discovery market reference."
          retry={
            onRetry ? (
              <button type="button" onClick={onRetry} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline">
                Retry
              </button>
            ) : undefined
          }
        />
      </TerminalSurface>
    );
  }

  const links = marketLinks(ref, m.base.address);
  const saved = watchlist.saved.has(ref.marketKey);
  const baseSymbol = m.base.symbol || shortAddress(m.base.address);
  const quoteSymbol = m.quote.symbol || shortAddress(m.quote.address);
  const pairLabel = `${baseSymbol}/${quoteSymbol}`;
  const chain = ref.chainId;
  const v4 = ref.venueId === "uniswap-v4";
  const v3 = venueId === "uniswap-v3";
  const windows = m.windows;
  const freshness = m.freshness;
  const fresh = screenerRowFreshness({ freshness, lastSwapAt: m.lastSwapAt, metricsAsOf: m.metricsAsOf }, nowMs);
  const coverage = screenerCoverageNote(windows);
  const m5Coverage = windowCoverageNote(windows?.m5?.coverage);
  const h1Coverage = windowCoverageNote(windows?.h1?.coverage);
  const related = data.relatedMarkets ?? [];
  const otherPools = related.filter((r) => pairIdentity(r) === pairIdentity(m));
  const liquidity = liquidityLabel(m, baseSymbol, quoteSymbol, venueId);
  const price = priceLabel(m, quoteSymbol);
  const supply = tokenAmount(m.base.totalSupply, m.base.decimals);
  const fdv = supply != null && m.priceUsd != null ? mulPrice(supply, m.priceUsd) : null;
  const vol5 = formatWindowVolume(windows?.m5, quoteSymbol);
  const vol1h = formatWindowVolume(windows?.h1, quoteSymbol);
  const trades5 = formatWindowCount(windows?.m5?.trades, windows?.m5, "Trades");
  const buys5 = formatWindowCount(windows?.m5?.buys, windows?.m5, "Buys");
  const sells5 = formatWindowCount(windows?.m5?.sells, windows?.m5, "Sells");
  const trades1h = formatWindowCount(windows?.h1?.trades, windows?.h1, "Trades");
  const buys1h = formatWindowCount(windows?.h1?.buys, windows?.h1, "Buys");
  const sells1h = formatWindowCount(windows?.h1?.sells, windows?.h1, "Sells");

  const stripItems: Stat[] = [
    {
      id: "price",
      label: "Price",
      value: price,
      reason: price == null ? "No indexed price for this market yet." : null,
      sub: windows?.m5 ? (
        <ChangeCell value={windows.m5.priceChangePct} reason={windows.m5.priceChangeReason ?? windows.m5.reason ?? "5m change was not sent for this market."} />
      ) : (
        <span className="text-pf-fg-3">5m change unavailable</span>
      ),
    },
    {
      id: "chg1h",
      label: "1h change",
      value: windows?.h1 ? (
        <ChangeCell value={windows.h1.priceChangePct} reason={windows.h1.priceChangeReason ?? windows.h1.reason ?? "1h change was not sent for this market."} />
      ) : null,
      reason: windows ? null : "Window metrics were not sent for this market.",
    },
    {
      id: "liq",
      label: "Liquidity",
      value: liquidity.value,
      reason: liquidity.reason,
      sub: liquidity.note ? <span className="text-pf-fg-3">{liquidity.note}</span> : null,
    },
    {
      id: "vol5",
      label: "Volume 5m",
      value: vol5.value,
      reason: vol5.reason,
      sub: <span className="text-pf-fg-3">{m5Coverage === "complete" ? "Closed window" : WINDOW_COVERAGE_LABEL[m5Coverage]}</span>,
    },
    {
      id: "vol1h",
      label: "Volume 1h",
      value: vol1h.value,
      reason: vol1h.reason,
      sub: <span className="text-pf-fg-3">{h1Coverage === "complete" ? "Closed window" : WINDOW_COVERAGE_LABEL[h1Coverage]}</span>,
    },
    {
      id: "txns5",
      label: "Txns 5m",
      value: trades5.value,
      reason: trades5.reason,
      sub:
        buys5.value != null && sells5.value != null ? (
          <span className="font-mono tabular-nums text-pf-fg-3">
            {buys5.value}B / {sells5.value}S
          </span>
        ) : (
          <span className="text-pf-fg-3">{buys5.reason ?? sells5.reason ?? "Buys/sells unavailable"}</span>
        ),
    },
  ];

  return (
    <TerminalSurface className={cn("flex min-w-0 flex-col gap-5", className)}>
      <nav className="pf-t-xs text-pf-fg-3">
        <Link href={TERMINAL_HOME_HREF} className="text-pf-accent hover:underline">
          ← Markets
        </Link>
      </nav>

      <header className="flex min-w-0 flex-wrap items-start justify-between gap-4 border-b border-pf-line pb-4">
        <div className="min-w-0 space-y-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <PairGlyph baseSymbol={baseSymbol} quoteSymbol={quoteSymbol} size={28} />
            <h1 className="pf-t-2xl m-0 min-w-0 font-semibold tracking-tight text-pf-fg-1">
              {baseSymbol} <span className="text-pf-fg-3">/</span> {quoteSymbol}
            </h1>
          </div>
          <p className="pf-t-sm m-0 text-pf-fg-2">
            Robinhood Chain {DISCOVERY_CHAIN_ID} · {m.venueName}
            <span className="text-pf-fg-3"> · {ref.venueId}</span>
          </p>
          <p className="pf-t-xs m-0 max-w-[68ch] text-pf-fg-3">
            5m and 1h volume, trades, buys, and sells appear only when that window&apos;s coverage is complete. A dash is missing data, not zero. 24h volume uses the same closed window as the Volume board. Venue-specific claims are limited to the indexed venue id.
          </p>
          <dl className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 pf-t-xs text-pf-fg-3">
            <div className="min-w-0">
              <dt className="inline text-pf-fg-3">Pool ID </dt>
              <dd className="inline break-all font-mono text-pf-fg-2" title={ref.poolId}>
                {shortAddress(ref.poolId, 8)}
              </dd>
            </div>
            {ref.poolManager ? (
              <div className="min-w-0">
                <dt className="inline text-pf-fg-3">PoolManager </dt>
                <dd className="inline">
                  <ExplorerLink value={ref.poolManager} kind="address" chainId={chain} />
                </dd>
              </div>
            ) : null}
            <div>
              <dt className="inline text-pf-fg-3">Created </dt>
              <dd className="inline text-pf-fg-2">{timeAgo(m.createdAt)}</dd>
            </div>
          </dl>
        </div>

        <div className="flex w-full min-w-0 flex-col items-stretch gap-2 text-left sm:w-auto sm:items-end sm:text-right">
          <MetricValue value={price} reason={price == null ? "No indexed price." : null} size="xl" />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <FreshnessPill status={fresh.status} ageSeconds={fresh.ageSeconds} coverage={coverage} />
            <Link href={discoveryCompareHref([ref.marketKey])} className="pf-t-xs text-pf-accent underline-offset-2 hover:underline">
              Compare
            </Link>
            <button
              type="button"
              aria-pressed={saved}
              onClick={() => watchlist.toggle(ref.marketKey)}
              className="pf-t-xs text-pf-fg-2 underline-offset-2 hover:underline"
            >
              {saved ? "Saved on this browser" : "Save to watchlist"}
            </button>
            <span
              className="pf-t-xs inline-flex items-center gap-1.5 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 py-0.5 text-pf-fg-2"
              title="5m window coverage within PairFi indexed scope"
              data-window-coverage="m5"
            >
              <span className="font-medium text-pf-fg-1">5m</span>
              <span className="min-w-0 truncate">{WINDOW_COVERAGE_LABEL[m5Coverage]}</span>
            </span>
            <span
              className="pf-t-xs inline-flex items-center gap-1.5 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 py-0.5 text-pf-fg-2"
              title="1h window coverage within PairFi indexed scope"
              data-window-coverage="h1"
            >
              <span className="font-medium text-pf-fg-1">1h</span>
              <span className="min-w-0 truncate">{WINDOW_COVERAGE_LABEL[h1Coverage]}</span>
            </span>
          </div>
          <p className="pf-t-micro m-0 max-w-[28ch] text-pf-fg-3">{RETAINED_HISTORY_LABEL}</p>
        </div>
      </header>

      <StatStrip items={stripItems} label="Market windows" columns={6} />

      <Section
        title="Chart"
        description="5m / 1h primary · extra TFs only when stored"
        actions={<span className="pf-t-micro text-pf-fg-3">Unstored resolutions stay unavailable</span>}
      >
        <DiscoveryMarketChart chainId={chainId} venueId={venueId} poolId={poolId} quoteSymbol={quoteSymbol} />
      </Section>

      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <Section title="Activity" description="Closed 5m / 1h windows">
          <WindowActivityTable windows={windows} quoteSymbol={quoteSymbol} trades1h={trades1h} buys1h={buys1h} sells1h={sells1h} />
        </Section>
        <Section title="Pool" description={m.venueName}>
          <PoolFacts m={m} chain={chain} v4={v4} v3={v3} liquidity={liquidity} />
        </Section>
      </div>

      <Section title="Token" description={m.base.name || baseSymbol}>
        <TokenFacts
          m={m}
          chain={chain}
          baseSymbol={baseSymbol}
          price={price}
          supply={supply}
          fdv={fdv}
          assetHref={links.researchHref}
        />
      </Section>

      <Section title="Recent trades" description="Indexed swaps · retained history only">
        <TradesTable
          swaps={data.swaps}
          m={m}
          chain={chain}
          chainId={chainId}
          venueId={venueId}
          poolId={poolId}
          initialCursor={data.nextSwapCursor ?? null}
          baseSymbol={baseSymbol}
          quoteSymbol={quoteSymbol}
        />
      </Section>

      <Section title="Large trades" description="Indexed swaps at or above a USD threshold · retained history only">
        <LargeTradesPanel swaps={data.swaps} m={m} chain={chain} baseSymbol={baseSymbol} quoteSymbol={quoteSymbol} />
      </Section>

      <Section title="Other pools" description={`${baseSymbol} / ${quoteSymbol}`}>
        <OtherPools
          pools={otherPools}
          browseHref={`${TERMINAL_HOME_HREF}?base=${encodeURIComponent(m.base.address)}&quote=${encodeURIComponent(m.quote.address)}`}
        />
      </Section>

      <MarketCommandCenter
        baseToken={m.base.address}
        quoteAsset={m.quote.address}
        pairId={null}
        discovery={{ chainId, venueId, poolId }}
        attachment={{
          chainId: chain,
          venueId: ref.venueId,
          poolId: ref.poolId,
          pairLabel,
          marketHref: links.marketHref,
          researchHref: links.researchHref,
          walletsHref: links.walletsHref,
        }}
        windows={windows}
        freshness={freshness}
      />
    </TerminalSurface>
  );
}

function WindowActivityTable({
  windows,
  quoteSymbol,
  trades1h,
  buys1h,
  sells1h,
}: {
  windows: DiscoveryTerminalWindows | undefined;
  quoteSymbol: string;
  trades1h: { value: string | null; reason: string | null };
  buys1h: { value: string | null; reason: string | null };
  sells1h: { value: string | null; reason: string | null };
}) {
  if (!windows) {
    return (
      <p className="pf-t-sm m-0 text-pf-fg-3">
        Window metrics were not sent for this market. Treat 5m/1h activity as unavailable — PairFi does not invent values.
      </p>
    );
  }

  const rows: { key: string; label: string; w: DiscoveryWindowMetrics }[] = [
    { key: "m5", label: "5m", w: windows.m5 },
    { key: "h1", label: "1h", w: windows.h1 },
  ];

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[28rem] border-collapse pf-t-sm">
        <thead>
          <tr className="border-b border-pf-line text-left pf-t-micro uppercase tracking-wider text-pf-fg-3">
            {["Window", "Change", "Volume", "Buys", "Sells", "Txns", "Coverage"].map((h) => (
              <th key={h} className="px-2 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, label, w }) => {
            const vol = formatWindowVolume(w, quoteSymbol);
            const buys = formatWindowCount(w.buys, w, "Buys");
            const sells = formatWindowCount(w.sells, w, "Sells");
            const trades = formatWindowCount(w.trades, w, "Trades");
            return (
              <tr key={key} className="border-b border-pf-line last:border-0">
                <th scope="row" className="px-2 py-2.5 text-left font-medium text-pf-fg-1">
                  {label}
                </th>
                <td className="px-2 py-2.5">
                  <ChangeCell value={w.priceChangePct} reason={w.priceChangeReason ?? w.reason} />
                </td>
                <td className="px-2 py-2.5">
                  <MetricValue value={vol.value} reason={vol.reason} size="sm" />
                </td>
                <td className="px-2 py-2.5">
                  <MetricValue value={key === "h1" ? buys1h.value ?? buys.value : buys.value} reason={buys.reason} size="sm" />
                </td>
                <td className="px-2 py-2.5">
                  <MetricValue value={key === "h1" ? sells1h.value ?? sells.value : sells.value} reason={sells.reason} size="sm" />
                </td>
                <td className="px-2 py-2.5">
                  <MetricValue value={key === "h1" ? trades1h.value ?? trades.value : trades.value} reason={trades.reason} size="sm" />
                </td>
                <td className="px-2 py-2.5 pf-t-xs text-pf-fg-2">{WINDOW_COVERAGE_LABEL[windowCoverageNote(w.coverage)]}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PoolFacts({
  m,
  chain,
  v4,
  v3,
  liquidity,
}: {
  m: DiscoveryMarketRow;
  chain: number;
  v4: boolean;
  v3: boolean;
  liquidity: { value: string | null; reason: string | null; note: string | null };
}) {
  return (
    <dl className="grid gap-2 pf-t-sm sm:grid-cols-2">
      <KV k="Venue" v={m.venueName} />
      {v4 ? (
        <>
          <KV k="Pool ID" v={<span className="break-all font-mono" title={m.poolId}>{m.poolId}</span>} />
          <KV
            k="PoolManager"
            v={m.poolManager ? <ExplorerLink value={m.poolManager} kind="address" chainId={chain} /> : "—"}
          />
          <KV k="Fee" v={feeLabel(m.feeTier)} />
          <KV k="Tick spacing" v={m.tickSpacing ?? "—"} />
          <KV
            k="Hook"
            v={
              m.hooks && !/^0x0{40}$/i.test(m.hooks) ? (
                <ExplorerLink value={m.hooks} kind="address" chainId={chain} />
              ) : m.hooks ? (
                "None"
              ) : (
                "—"
              )
            }
          />
        </>
      ) : v3 ? (
        <>
          <KV
            k="Pool contract"
            v={v3PoolContract(m) ? <ExplorerLink value={v3PoolContract(m)!} kind="address" chainId={chain} /> : "—"}
          />
          <KV k="Fee" v={feeLabel(m.feeTier, m.venueId)} />
          <KV k="Tick spacing" v={m.tickSpacing == null ? "—" : m.tickSpacing} />
        </>
      ) : (
        <>
          <KV
            k="Pair contract"
            v={m.poolAddress ? <ExplorerLink value={m.poolAddress} kind="address" chainId={chain} /> : "—"}
          />
          <KV k="Fee" v={feeLabel(m.feeTier, m.venueId)} />
        </>
      )}
      <KV k="Token 0" v={m.currency0 ? <ExplorerLink value={m.currency0} kind="token" chainId={chain} /> : "—"} />
      <KV k="Token 1" v={m.currency1 ? <ExplorerLink value={m.currency1} kind="token" chainId={chain} /> : "—"} />
      <KV k="Created" v={<ClientTime date={m.createdAt} />} />
      <KV k="Created block" v={m.createdBlock ?? "—"} />
      <KV
        k="Liquidity"
        v={
          <span className="inline-flex flex-col items-end gap-0.5">
            {liquidity.value ? (
              <span className="font-mono tabular-nums">{liquidity.value}</span>
            ) : (
              <MetricValue value={null} reason={liquidity.reason} size="sm" />
            )}
            {liquidity.note ? <span className="pf-t-micro text-pf-fg-3">{liquidity.note}</span> : null}
          </span>
        }
      />
    </dl>
  );
}

function TokenFacts({
  m,
  chain,
  baseSymbol,
  price,
  supply,
  fdv,
  assetHref,
}: {
  m: DiscoveryMarketRow;
  chain: number;
  baseSymbol: string;
  price: string | null;
  supply: string | null;
  fdv: string | null;
  assetHref: string;
}) {
  return (
    <div className="space-y-3">
      <dl className="grid gap-2 pf-t-sm sm:grid-cols-2">
        <KV k="Name" v={m.base.name || shortAddress(m.base.address)} />
        <KV k="Symbol" v={baseSymbol} />
        <KV k="Contract" v={<ExplorerLink value={m.base.address} kind="token" chainId={chain} />} />
        <KV k="Decimals" v={m.base.decimals ?? "—"} />
        <KV k="Total supply" v={supply != null ? formatDecimalString(supply) : "—"} />
        <KV k="Price" v={price ?? "—"} />
        {fdv != null ? <KV k="FDV" v={formatUsd(fdv)} /> : null}
      </dl>
      <Link href={assetHref} className="pf-t-xs text-pf-accent hover:underline">
        Other token markets →
      </Link>
    </div>
  );
}

function TradesTable({
  swaps: initialSwaps,
  m,
  chain,
  chainId,
  venueId,
  poolId,
  initialCursor,
  baseSymbol,
  quoteSymbol,
}: {
  swaps: DiscoverySwapRow[];
  m: DiscoveryMarketRow;
  chain: number;
  chainId: string;
  venueId: string;
  poolId: string;
  initialCursor: string | null;
  baseSymbol: string;
  quoteSymbol: string;
}) {
  const [swaps, setSwaps] = useState(initialSwaps);
  const [cursor, setCursor] = useState(initialCursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tradeSource, setTradeSource] = useState({ swaps: initialSwaps, cursor: initialCursor });

  if (tradeSource.swaps !== initialSwaps || tradeSource.cursor !== initialCursor) {
    setTradeSource({ swaps: initialSwaps, cursor: initialCursor });
    setSwaps(initialSwaps);
    setCursor(initialCursor);
    setError(null);
  }

  async function loadMore() {
    if (!cursor || loading) return;
    setLoading(true);
    setError(null);
    try {
      const page = await fetchDiscoverySwaps({ chainId, venueId, poolId, cursor });
      setSwaps((current) => {
        const seen = new Set(current.map((row) => row.id));
        return [...current, ...page.swaps.filter((row) => !seen.has(row.id))];
      });
      setCursor(page.nextCursor);
    } catch {
      setError("More trades could not be loaded from retained indexed history.");
    } finally {
      setLoading(false);
    }
  }

  if (swaps.length === 0) {
    return (
      <p className="pf-t-sm m-0 py-6 text-center text-pf-fg-3">
        No trades in retained indexed history for this market.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap border-collapse pf-t-xs">
          <thead>
            <tr className="border-b border-pf-line text-left pf-t-micro uppercase tracking-wider text-pf-fg-3">
              {["Time", "Side", "Price", "Amount", "USD value", "Wallet", "Tx"].map((h) => (
                <th key={h} className="px-2 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {swaps.map((s) => {
              const amount = tokenAmount(s.baseAmount, m.base.decimals);
              return (
                <tr key={s.id} className="border-b border-pf-line last:border-0">
                  <td className="px-2 py-2.5">
                    <ClientTime date={s.timestamp} />
                  </td>
                  <td className="px-2 py-2.5 font-medium text-pf-fg-1">{s.side}</td>
                  <td className="px-2 py-2.5 font-mono tabular-nums">
                    {s.priceUsd != null ? formatUsd(s.priceUsd, false) : formatQuotePrice(s.priceQuote, quoteSymbol)}
                  </td>
                  <td className="px-2 py-2.5 font-mono tabular-nums">
                    {amount != null ? formatDecimalString(amount) : "—"} {baseSymbol}
                  </td>
                  <td className="px-2 py-2.5 font-mono tabular-nums">
                    {amount != null && s.priceUsd != null ? formatUsd(mulPrice(amount, s.priceUsd)) : "—"}
                  </td>
                  <td className="px-2 py-2.5">
                    {s.trader ? <ExplorerLink value={s.trader} kind="address" chainId={chain} /> : "—"}
                  </td>
                  <td className="px-2 py-2.5">
                    <ExplorerLink value={s.txHash} kind="tx" chainId={chain} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {cursor ? (
        <button
          type="button"
          onClick={() => void loadMore()}
          disabled={loading}
          className="inline-flex h-9 items-center justify-center rounded-[var(--pf-radius)] border border-pf-line px-3 pf-t-xs font-medium text-pf-fg-2 disabled:opacity-50"
          data-load-more-swaps="true"
        >
          {loading ? "Loading…" : "Load more trades"}
        </button>
      ) : null}
      {error ? (
        <p role="alert" className="pf-t-xs m-0 text-pf-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function LargeTradesPanel({
  swaps,
  m,
  chain,
  baseSymbol,
  quoteSymbol,
}: {
  swaps: DiscoverySwapRow[];
  m: DiscoveryMarketRow;
  chain: number;
  baseSymbol: string;
  quoteSymbol: string;
}) {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const thresholdUsd = coerceLargeTradeUsd(sp.get("minTradeUsd"), DEFAULT_LARGE_TRADE_USD);
  const filtered = useMemo(
    () => filterLargeTrades(swaps, m.base.decimals, thresholdUsd),
    [swaps, m.base.decimals, thresholdUsd],
  );

  const setThreshold = (next: number) => {
    const params = new URLSearchParams(sp.toString());
    const value = coerceLargeTradeUsd(next);
    if (value === DEFAULT_LARGE_TRADE_USD) params.delete("minTradeUsd");
    else params.set("minTradeUsd", String(value));
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="pf-t-xs m-0 text-pf-fg-3">
          Among the latest indexed swaps returned for this market. Missing USD size is withheld, not drawn as $0.
        </p>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Large trade USD threshold">
          {LARGE_TRADE_USD_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              aria-pressed={thresholdUsd === preset}
              onClick={() => setThreshold(preset)}
              className={cn(
                "rounded-[var(--pf-radius)] px-2.5 py-1 pf-t-xs font-medium",
                thresholdUsd === preset
                  ? "bg-pf-accent/15 text-pf-accent"
                  : "text-pf-fg-3 hover:bg-pf-ink-2 hover:text-pf-fg-2",
              )}
            >
              ≥ ${preset.toLocaleString("en-US")}
            </button>
          ))}
        </div>
      </div>

      {filtered.unavailableReason ? (
        <UnavailableState title="Large trades unavailable" description={filtered.unavailableReason} compact />
      ) : filtered.trades.length === 0 ? (
        <p className="pf-t-sm m-0 py-6 text-center text-pf-fg-3">
          {filtered.emptyReason ?? `No large trades at or above $${thresholdUsd.toLocaleString("en-US")}.`}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap border-collapse pf-t-xs">
            <thead>
              <tr className="border-b border-pf-line text-left pf-t-micro uppercase tracking-wider text-pf-fg-3">
                {["Time", "Side", "Price", "Amount", "USD value", "Wallet", "Tx"].map((h) => (
                  <th key={h} className="px-2 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.trades.map((s) => {
                const amount = tokenAmount(s.baseAmount, m.base.decimals);
                const notional = swapNotionalUsd(s, m.base.decimals);
                return (
                  <tr key={s.id} className="border-b border-pf-line last:border-0">
                    <td className="px-2 py-2.5">
                      <ClientTime date={s.timestamp} />
                    </td>
                    <td className="px-2 py-2.5 font-medium text-pf-fg-1">{s.side}</td>
                    <td className="px-2 py-2.5 font-mono tabular-nums">
                      {s.priceUsd != null ? formatUsd(s.priceUsd, false) : formatQuotePrice(s.priceQuote, quoteSymbol)}
                    </td>
                    <td className="px-2 py-2.5 font-mono tabular-nums">
                      {amount != null ? formatDecimalString(amount) : "—"} {baseSymbol}
                    </td>
                    <td className="px-2 py-2.5 font-mono tabular-nums">
                      {notional != null ? formatUsd(notional) : "—"}
                    </td>
                    <td className="px-2 py-2.5">
                      {s.trader ? <ExplorerLink value={s.trader} kind="address" chainId={chain} /> : "—"}
                    </td>
                    <td className="px-2 py-2.5">
                      <ExplorerLink value={s.txHash} kind="tx" chainId={chain} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function OtherPools({
  pools,
  browseHref,
}: {
  pools: DiscoveryMarketRow[];
  browseHref: string;
}) {
  return (
    <div className="space-y-3">
      <Link href={browseHref} className="pf-t-xs text-pf-accent hover:underline">
        Browse all pools →
      </Link>
      {pools.length === 0 ? (
        <p className="pf-t-sm m-0 text-pf-fg-3">No other pools in the related result set.</p>
      ) : (
        <ul className="m-0 grid list-none gap-0 p-0 md:grid-cols-2">
          {pools.map((r) => {
            const href = discoveryMarketHref(r);
            return (
              <li key={r.marketKey} className="border-b border-pf-line last:border-0 md:odd:border-r">
                <Link href={href} className="block min-w-0 px-3 py-3 pf-t-xs hover:bg-pf-ink-2">
                  <div className="flex justify-between gap-2">
                    <span className="text-pf-fg-1">
                      {r.venueName} · {feeLabel(r.feeTier, r.venueId)}
                    </span>
                    <span className="font-mono tabular-nums text-pf-fg-2">
                      {r.liquidityUsd != null && String(r.liquidityUsd).trim() !== ""
                        ? `${formatUsd(r.liquidityUsd)} liq`
                        : r.venueId === "uniswap-v3"
                          ? V3_LIQUIDITY_USD_LABEL
                          : "Liquidity unavailable"}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-pf-fg-3">
                    {shortAddress(r.poolId, 8)} · Tick {r.tickSpacing ?? "—"}
                  </p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function KV({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-3 border-b border-pf-line py-1.5 last:border-0">
      <dt className="shrink-0 text-pf-fg-3">{k}</dt>
      <dd className="m-0 min-w-0 text-right text-pf-fg-1">{v}</dd>
    </div>
  );
}
