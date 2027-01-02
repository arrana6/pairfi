"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Sparkles } from "lucide-react";
import { MarketChartInvestigation } from "@/components/terminal/market-chart-investigation";
import { MarketRecoveryNav } from "@/components/terminal/market-recovery-nav";
import { AgentDock, type AgentAvailability, type TokenAgentTab } from "@/components/terminal/token-agent-workspace";
import { MetricLedger, PriceText, TokenMetricRibbon } from "@/components/terminal/token-metric-ribbon";
import { WhyNowPanel } from "@/components/terminal/why-now-panel";
import { ExplorerLink } from "@/components/explorer-link";
import { ClientTime } from "@/components/client-time";
import { MarketCommandCenter } from "@/components/terminal/market-command";
import {
  ChangeCell,
  EmptyState,
  FreshnessPill,
  MetricValue,
  PairGlyph,
  StatStrip,
  TerminalSurface,
  UnavailableState,
  type Stat,
} from "@/components/terminal-ui";
import { TERMINAL_HOME_HREF } from "@/components/terminal-ui/market-source";
import {
  fetchDiscoverySwaps,
  useDiscoveryCandles,
  type DiscoveryMarketDetailResponse,
  type DiscoveryMarketRow,
  type DiscoverySwapRow,
} from "@/hooks/use-api";
import { mulPrice } from "@/lib/discovery/pricing";
import { readPriceProvenance, type PriceProvenanceSummary } from "@/lib/discovery/price-provenance";
import { feeLabel, pairIdentity, tokenAmount } from "@/lib/discovery/terminal";
import type { DiscoveryTerminalWindows, DiscoveryWindowMetrics } from "@/lib/discovery/terminal-metrics";
import {
  DEFAULT_LARGE_TRADE_USD,
  LARGE_TRADE_USD_PRESETS,
  coerceLargeTradeUsd,
  filterLargeTrades,
  swapNotionalUsd,
} from "@/lib/discovery/terminal-trades";
import { formatCount, formatDecimalString, formatUsd, shortAddress } from "@/lib/format";
import {
  DISCOVERY_CHAIN_ID,
  discoveryAssetHref,
  discoveryMarketHref,
  marketLinks,
  marketRefFrom,
  type MarketRef,
} from "@/lib/terminal/market-ref";
import { discoveryCompareHref } from "@/lib/terminal/compare";
import { presentPoolDex } from "@/lib/terminal/asset-detail-model";
import { isAssetAddress } from "@/lib/terminal/market-scope";
import { buildTokenMetrics, formatDuration, type CandleInput, type TokenMetricsModel } from "@/lib/terminal/token-metrics";
import { useDiscoveryWatchlist } from "@/components/terminal/use-watchlist";
import {
  V3_LIQUIDITY_USD_LABEL,
  V3_LIQUIDITY_USD_REASON,
  UNKNOWN_LIQUIDITY_USD_REASON,
  screenerRowFreshness,
} from "@/components/terminal/market-screener-model";
import { cn } from "@/lib/utils";

const FOCUS_RING =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent";

export type MarketWorkspaceProps = {
  chainId: string;
  venueId: string;
  poolId: string;
  data: DiscoveryMarketDetailResponse;
  refreshFailed?: boolean;
  refreshing?: boolean;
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

function buildMarketRef(chainId: string, venueId: string, poolId: string, poolManager?: string | null): MarketRef | null {
  return marketRefFrom({ chainId, venueId, poolId, poolManager });
}

/** Desktop: the rail sits beside the chart. Below lg it becomes a bottom sheet that stays mounted. */
function useIsDesktop(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(DESKTOP_QUERY);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => true,
  );
}

const DESKTOP_QUERY = "(min-width: 1024px)";

type MarketPane = "trades" | "activity" | "large" | "token" | "notes" | "ledger";

/** History and extended metadata sit below the chart and the agent rail. */
function MarketPaneTabs({
  trades,
  activity,
  large,
  token,
  notes,
  ledger,
}: {
  trades: ReactNode;
  activity: ReactNode;
  large: ReactNode;
  token: ReactNode;
  notes: ReactNode;
  ledger: ReactNode;
}) {
  const [pane, setPane] = useState<MarketPane>("trades");
  const panes = [
    ["trades", "Trades", trades],
    ["activity", "Buys & sells", activity],
    ["large", "Large trades", large],
    ["token", "Pool & token", token],
    ["notes", "Evidence", notes],
    ["ledger", "Data ledger", ledger],
  ] as const;
  const movePane = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const index = panes.findIndex(([id]) => id === pane);
    const next = event.key === "Home" ? 0 : event.key === "End" ? panes.length - 1 : event.key === "ArrowRight" ? (index + 1) % panes.length : (index - 1 + panes.length) % panes.length;
    const nextId = panes[next]![0];
    setPane(nextId);
    requestAnimationFrame(() => document.getElementById(`market-pane-${nextId}`)?.focus());
  };
  return (
    <section className="min-w-0 border border-pf-line bg-pf-ink-1" aria-label="Market history">
      <div className="flex overflow-x-auto border-b border-pf-line [scrollbar-width:none]" role="tablist" aria-label="Market history" onKeyDown={movePane}>
        {panes.map(([id, label]) => (
          <button
            key={id}
            id={`market-pane-${id}`}
            type="button"
            role="tab"
            aria-selected={pane === id}
            aria-controls={`market-pane-panel-${id}`}
            tabIndex={pane === id ? 0 : -1}
            onClick={() => setPane(id)}
            className={cn(
              "h-10 shrink-0 border-b-2 px-3 pf-t-xs font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent",
              pane === id ? "border-pf-accent text-pf-fg-1" : "border-transparent text-pf-fg-3 hover:text-pf-fg-2",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div id={`market-pane-panel-${pane}`} role="tabpanel" aria-labelledby={`market-pane-${pane}`} className="min-w-0 p-3">{panes.find(([id]) => id === pane)?.[2]}</div>
    </section>
  );
}

function whaleState(swaps: DiscoverySwapRow[], model: TokenMetricsModel): { state: AgentAvailability; note: string } {
  if (swaps.length === 0) {
    return model.candles?.tapeMissing
      ? { state: "limited", note: "Raw swaps are not retained for this pool, so individual large trades cannot be listed." }
      : { state: "limited", note: "No retained swaps for this pool, so there is no large-trade evidence." };
  }
  if (!swaps.some((s) => s.priceUsd != null)) {
    return { state: "limited", note: "Retained swaps have no USD value, so a USD threshold cannot be applied." };
  }
  return { state: "available", note: `Screens the latest ${swaps.length} retained swaps against a USD threshold. Not a full-history whale scan.` };
}

/** Professional Discovery market detail workspace for one pool (chain 4663). */
export function MarketWorkspace({ chainId, venueId, poolId, data, refreshFailed, refreshing, onRetry, className }: MarketWorkspaceProps) {
  const watchlist = useDiscoveryWatchlist();
  const desktop = useIsDesktop();
  const [agentTab, setAgentTab] = useState<TokenAgentTab>("analyze");
  const [sheetRequested, setSheetOpen] = useState(false);
  const sheetOpen = sheetRequested && !desktop;
  const sheetRef = useRef<HTMLElement>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const backHref = TERMINAL_HOME_HREF;
  const candleQuery = useDiscoveryCandles(chainId, venueId, poolId, "5m");
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!sheetOpen) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = sheetRef.current;
    const focusable = () => [...(root?.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex='-1'])") ?? [])].filter((node) => !node.hasAttribute("disabled") && node.tabIndex !== -1 && !node.closest("[hidden]"));
    focusable()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSheetOpen(false);
        return;
      }
      if (event.key !== "Tab" || !root) return;
      const nodes = focusable();
      if (nodes.length === 0) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [sheetOpen]);

  const m = data.market;
  const candleInput: CandleInput = candleQuery.isLoading
    ? { state: "loading" }
    : (candleQuery.isError && !candleQuery.data) || !candleQuery.data
      ? { state: "error" }
      : { state: "ready", candles: candleQuery.data.candles };
  const model = useMemo(() => buildTokenMetrics(m, candleInput, nowMs), [m, candleInput.state, candleQuery.data, nowMs]); // eslint-disable-line react-hooks/exhaustive-deps
  const ref = buildMarketRef(chainId, venueId, poolId, m.poolManager) ?? marketRefFrom({
    chainId: DISCOVERY_CHAIN_ID,
    venueId,
    poolId,
    poolManager: m.poolManager,
  });

  if (!ref) {
    return (
      <TerminalSurface className={cn("min-w-0", className)}>
        <MarketRecoveryNav />
        <UnavailableState
          title="Invalid market identity"
          description="The route parameters are not a well-formed Discovery market reference."
          retry={
            onRetry ? (
              <button type="button" onClick={onRetry} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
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
  const related = data.relatedMarkets ?? [];
  const otherPools = related.filter((r) => pairIdentity(r) === pairIdentity(m));
  const liquidity = liquidityLabel(m, baseSymbol, quoteSymbol, venueId);
  const supply = tokenAmount(m.base.totalSupply, m.base.decimals);
  const priceProvenance = readPriceProvenance(m.priceProvenance);
  const trades1h = formatWindowCount(windows?.h1?.trades, windows?.h1, "Trades");
  const buys1h = formatWindowCount(windows?.h1?.buys, windows?.h1, "Buys");
  const sells1h = formatWindowCount(windows?.h1?.sells, windows?.h1, "Sells");
  const metadataResolved = (m.base as { metadataStatus?: string }).metadataStatus === "RESOLVED";
  const usdLabel = model.quoteUsd.kind === "peg" ? "USD" : "USD est.";
  const whales = whaleState(data.swaps, model);
  const indexerDetail = model.indexer.certifiedThrough
    ? `Discovery metrics for this venue are certified through ${new Date(model.indexer.certifiedThrough).toISOString().slice(0, 16).replace("T", " ")} UTC.`
    : "Discovery has no certified metrics coverage for this venue.";

  const selectAgent = (next: TokenAgentTab) => {
    setAgentTab(next);
    if (!desktop) setSheetOpen(true);
  };
  const largeTrades = (key: string) => (
    <LargeTradesPanel key={key} swaps={data.swaps} m={m} chain={chain} baseSymbol={baseSymbol} quoteSymbol={quoteSymbol} />
  );
  const lifetime: Stat[] = [
    { id: "swaps", label: "Indexed swaps", value: m.tradeCount > 0 ? formatCount(m.tradeCount) : null, reason: model.candles?.tapeMissing ? "Raw swaps are not retained for this pool." : "No indexed swaps.", sub: <span className="text-pf-fg-3">all indexed</span> },
    { id: "buys", label: "Buys", value: m.tradeCount > 0 && m.buyCount != null ? formatCount(m.buyCount) : null, reason: "Needs the raw swap tape.", tone: "up" },
    { id: "sells", label: "Sells", value: m.tradeCount > 0 && m.sellCount != null ? formatCount(m.sellCount) : null, reason: "Needs the raw swap tape.", tone: "down" },
    { id: "candle-trades", label: "Trades in candles", value: model.candles ? formatCount(model.candles.trades) : null, reason: "No indexed candles.", sub: model.candles ? <span className="text-pf-fg-3">{model.candles.count} 5m candles</span> : null },
    { id: "volume", label: "Indexed volume", value: model.volume.status !== "unavailable" ? model.volume.value : null, reason: model.volume.basis, sub: model.volume.sub ? <span className="text-pf-fg-3">{model.volume.sub}</span> : null },
    { id: "last", label: "Last trade", value: m.lastSwapAt ? `${formatDuration(model.observation.ageSeconds) ?? "—"} ago` : null, reason: "No indexed swap.", sub: m.lastSwapAt ? <ClientTime date={m.lastSwapAt} /> : null },
  ];

  return (
    <TerminalSurface className={cn("flex min-w-0 flex-col gap-2 pb-[calc(6.5rem+env(safe-area-inset-bottom))] lg:pb-0", className)}>
      {data.fixtureNotice ? (
        <p role="note" className="m-0 border border-pf-warn/40 bg-pf-warn/10 px-2 py-1 pf-t-xs text-pf-warn" data-fixture-notice="true">{data.fixtureNotice}</p>
      ) : null}
      {refreshing ? (
        <p role="status" className="pf-t-xs m-0 text-pf-fg-3">
          Rereading the indexed Discovery market. Current figures stay until the request returns.
        </p>
      ) : null}
      {refreshFailed ? (
        <p role="alert" className="pf-t-xs m-0 flex min-w-0 flex-wrap items-center gap-2 text-pf-fg-2">
          <span>Could not refresh this market. Showing the last indexed read. No figures were filled in.</span>
          {onRetry ? (
            <button type="button" onClick={onRetry} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
              Retry
            </button>
          ) : null}
        </p>
      ) : null}
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2" data-token-identity="true">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link href={backHref} className={`inline-flex size-11 shrink-0 items-center justify-center border border-pf-line text-pf-fg-2 hover:text-pf-fg-1 ${FOCUS_RING}`} aria-label="Back to Terminal">
            <ArrowLeft className="size-4" aria-hidden />
          </Link>
          <PairGlyph baseSymbol={baseSymbol} quoteSymbol={quoteSymbol} size={28} />
          <div className="min-w-0">
            <h1 className="pf-t-lg m-0 flex min-w-0 items-baseline gap-1.5 font-semibold tracking-tight text-pf-fg-1">
              <Link href={links.researchHref} className={`truncate underline-offset-2 hover:underline ${FOCUS_RING}`}>
                {baseSymbol}
              </Link>
              <span className="text-pf-fg-3">/</span>
              {isAssetAddress(m.quote.address) ? (
                <Link href={discoveryAssetHref(m.quote.address)} className={`shrink-0 text-pf-fg-2 underline-offset-2 hover:underline ${FOCUS_RING}`}>
                  {quoteSymbol}
                </Link>
              ) : (
                <span className="shrink-0 text-pf-fg-2">{quoteSymbol}</span>
              )}
            </h1>
            <p className="pf-t-xs m-0 flex min-w-0 items-center gap-1.5 text-pf-fg-3">
              <span className="truncate" title={m.base.name ?? undefined}>{m.base.name || "Unnamed token"}</span>
              {metadataResolved ? (
                <span className="shrink-0 border border-pf-line px-1 text-[9px] uppercase tracking-[0.08em] text-pf-fg-3" title="Name, symbol and decimals were read from the token contract. This is not an endorsement or an audit.">
                  On-chain metadata
                </span>
              ) : null}
            </p>
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 pf-t-xs">
          <span className="border border-pf-line px-2 py-1 text-pf-fg-2">Robinhood Chain {DISCOVERY_CHAIN_ID}</span>
          <span className="border border-pf-line px-2 py-1 text-pf-fg-2">{presentPoolDex(m)} · {feeLabel(m.feeTier, m.venueId)}</span>
          <span className="inline-flex min-w-0 items-center gap-1 border border-pf-line px-2 py-1 text-pf-fg-3">
            {v4 ? "Pool ID" : "Pool"}
            {v4 ? (
              <ExplorerLink value={m.poolId} kind="bytes32" chainId={chain} />
            ) : (v3 ? v3PoolContract(m) : m.poolAddress) ? (
              <ExplorerLink value={(v3 ? v3PoolContract(m) : m.poolAddress)!} kind="address" chainId={chain} />
            ) : (
              "—"
            )}
          </span>
          <span
            className="border border-pf-line px-2 py-1 text-pf-fg-2"
            data-price-provenance={priceProvenance.grade}
            title={priceProvenance.detail}
          >
            {priceProvenance.label}
          </span>
          <FreshnessPill
            status={fresh.status}
            ageSeconds={fresh.ageSeconds}
            label={fresh.status === "fresh" ? "Indexer current" : fresh.status === "stale" ? "Indexer stale" : "Indexer unknown"}
            detail={indexerDetail}
          />
          <Link href={discoveryCompareHref([ref.marketKey])} className={`inline-flex min-h-11 items-center px-2 text-pf-fg-2 hover:text-pf-fg-1 ${FOCUS_RING}`}>
            Compare
          </Link>
          <button
            type="button"
            aria-pressed={saved}
            onClick={() => watchlist.toggle(ref.marketKey)}
            className={`inline-flex min-h-11 items-center px-2 text-pf-fg-2 hover:text-pf-fg-1 ${FOCUS_RING}`}
          >
            {saved ? "★ Saved" : "☆ Watch"}
          </button>
        </div>
        <p className="pf-t-xs m-0 text-pf-fg-3">Indexed Robinhood Chain {DISCOVERY_CHAIN_ID} history. This is not a Robinhood Chain Testnet 46630 market, and this page does not submit a swap.</p>
      </header>

      <TokenMetricRibbon model={model} />

      <div className="grid min-h-0 gap-2 lg:h-[clamp(32rem,calc(100dvh-17rem),50rem)] lg:grid-cols-[minmax(0,1fr)_minmax(20rem,25rem)]">
        <div className="flex min-h-0 min-w-0 flex-col gap-2">
          <MarketChartInvestigation
            chainId={chainId}
            venueId={venueId}
            poolId={poolId}
            quoteSymbol={quoteSymbol}
            pairLabel={pairLabel}
            usdLabel={usdLabel}
            nowMs={nowMs}
            emptyDetail={<EmptyChartFacts m={m} model={model} />}
            className="h-[min(64dvh,28rem)] lg:h-auto lg:min-h-0 lg:flex-1"
          />
          <PoolStrip m={m} chain={chain} v4={v4} v3={v3} baseSymbol={baseSymbol} quoteSymbol={quoteSymbol} />
        </div>

        {sheetOpen ? (
          <button type="button" className="fixed inset-0 z-[55] bg-black/55 lg:hidden" aria-label="Close DEXOMO Intelligence" onClick={() => setSheetOpen(false)} />
        ) : null}
        <aside
          ref={sheetRef}
          className={cn(
            "min-h-0 min-w-0",
            "max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-[60] max-lg:h-[85dvh] max-lg:pb-[env(safe-area-inset-bottom)] max-lg:shadow-[0_-12px_40px_rgba(0,0,0,0.5)] max-lg:transition-transform max-lg:duration-200",
            sheetOpen ? "max-lg:translate-y-0" : "max-lg:pointer-events-none max-lg:translate-y-full",
          )}
          inert={!desktop && !sheetOpen ? true : undefined}
          role={sheetOpen ? "dialog" : undefined}
          aria-modal={sheetOpen ? true : undefined}
          aria-label="DEXOMO Intelligence"
          data-agent-sheet={desktop ? "rail" : sheetOpen ? "open" : "closed"}
        >
          <MarketCommandCenter
            className="flex h-full min-h-0 flex-col"
            placement="rail"
            agentTab={agentTab}
            onAgentTab={selectAgent}
            onCloseAgents={() => setSheetOpen(false)}
            largeTrades={largeTrades("rail")}
            brief={model.brief}
            whales={whales}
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
        </aside>
      </div>

      <MarketPaneTabs
        trades={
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
            emptyMessage={
              model.candles?.tapeMissing
                ? `Raw swaps are not retained for this pool. ${formatCount(model.candles.trades)} trades are counted in its indexed candles.`
                : "No indexed trades for this pool. That is not proof it never traded on-chain."
            }
          />
        }
        activity={
          <div className="space-y-4">
            <StatStrip items={lifetime} label="Indexed activity" columns={6} />
            <div>
              <h3 className="pf-t-sm m-0 mb-1 font-semibold text-pf-fg-1">Certified windows</h3>
              <WindowActivityTable windows={windows} quoteSymbol={quoteSymbol} trades1h={trades1h} buys1h={buys1h} sells1h={sells1h} />
            </div>
          </div>
        }
        large={largeTrades("history")}
        token={
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <section>
              <h2 className="pf-t-sm m-0 font-semibold text-pf-fg-1">Pool</h2>
              <PoolFacts m={m} chain={chain} v4={v4} v3={v3} liquidity={liquidity} />
            </section>
            <section>
              <h2 className="pf-t-sm m-0 font-semibold text-pf-fg-1">Token</h2>
              <TokenFacts m={m} chain={chain} baseSymbol={baseSymbol} model={model} supply={supply} priceProvenance={priceProvenance} assetHref={links.researchHref} />
              <div className="mt-4">
                <h2 className="pf-t-sm m-0 font-semibold text-pf-fg-1">Other pools</h2>
                <OtherPools
                  pools={otherPools}
                  browseHref={`/discovery?base=${encodeURIComponent(m.base.address)}&quote=${encodeURIComponent(m.quote.address)}`}
                  tokenHref={links.researchHref}
                />
              </div>
            </section>
          </div>
        }
        notes={
          isAssetAddress(m.base.address) ? (
            <WhyNowPanel
              chainId={chain}
              asset={m.base.address}
              quoteAsset={isAssetAddress(m.quote.address) ? m.quote.address : null}
              pairId={null}
              researchHref={links.researchHref}
              walletsHref={links.walletsHref}
              venueId={ref.venueId}
              poolId={ref.poolId}
              windows={windows}
              freshness={freshness}
              groundInTerminalWindows
              launchHref="/discovery#market-scanners"
              surface="terminal"
            />
          ) : (
            <p className="pf-t-sm m-0 text-pf-fg-3">This market has no asset address for a longer note.</p>
          )
        }
        ledger={<MetricLedger model={model} />}
      />

      <div className="fixed inset-x-0 bottom-[calc(var(--pf-mnav-h)+env(safe-area-inset-bottom))] z-40 border-t border-pf-line bg-pf-ink-1/95 backdrop-blur lg:hidden">
        <div className="flex items-center gap-1 pl-2">
          <Sparkles className="size-3.5 shrink-0 text-pf-accent" aria-hidden />
          <div className="min-w-0 flex-1">
            <AgentDock tab={agentTab} open={sheetOpen} onOpen={selectAgent} />
          </div>
        </div>
      </div>
    </TerminalSurface>
  );
}

/** Essential identifiers kept under the chart so the first viewport answers "which pool is this?". */
function PoolStrip({
  m,
  chain,
  v4,
  v3,
  baseSymbol,
  quoteSymbol,
}: {
  m: DiscoveryMarketRow;
  chain: number;
  v4: boolean;
  v3: boolean;
  baseSymbol: string;
  quoteSymbol: string;
}) {
  const pool = v4 ? (
    <ExplorerLink value={m.poolId} kind="bytes32" chainId={chain} />
  ) : v3 ? (
    v3PoolContract(m) ? <ExplorerLink value={v3PoolContract(m)!} kind="address" chainId={chain} /> : "—"
  ) : m.poolAddress ? (
    <ExplorerLink value={m.poolAddress} kind="address" chainId={chain} />
  ) : (
    "—"
  );
  return (
    <section className="shrink-0 border border-pf-line bg-pf-ink-1 px-3 py-2" aria-label="Token and pool">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3 xl:grid-cols-6">
        <StripKV k={baseSymbol} v={<ExplorerLink value={m.base.address} kind="token" chainId={chain} />} />
        <StripKV k={quoteSymbol} v={<ExplorerLink value={m.quote.address} kind="token" chainId={chain} />} />
        <StripKV k={v4 ? "Pool ID" : "Pool"} v={pool} />
        {v4 ? (
          <StripKV k="PoolManager" v={m.poolManager ? <ExplorerLink value={m.poolManager} kind="address" chainId={chain} /> : "—"} />
        ) : (
          <StripKV k="Venue" v={presentPoolDex(m)} />
        )}
        <StripKV k="Fee" v={feeLabel(m.feeTier, m.venueId)} />
        <StripKV k="Created" v={<span className="font-mono">#{m.createdBlock ?? "—"}</span>} />
      </dl>
    </section>
  );
}

function StripKV({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-2 sm:justify-start">
      <dt className="pf-t-micro max-w-[45%] shrink-0 truncate uppercase tracking-[0.06em] text-pf-fg-3">{k}</dt>
      <dd className="pf-t-xs m-0 min-w-0 truncate text-pf-fg-1">{v}</dd>
    </div>
  );
}

/** What is known when a pool has no indexed candles, so the chart area still answers questions. */
function EmptyChartFacts({ m, model }: { m: DiscoveryMarketRow; model: TokenMetricsModel }) {
  return (
    <dl className="grid gap-1 border border-pf-line bg-pf-ink-0/40 p-3 pf-t-xs">
      <div className="flex justify-between gap-3">
        <dt className="text-pf-fg-3">Pool created</dt>
        <dd className="m-0 text-right text-pf-fg-1">{model.poolAge.value ? `${model.poolAge.value} ago` : "—"} · block {m.createdBlock ?? "—"}</dd>
      </div>
      <div className="flex justify-between gap-3">
        <dt className="text-pf-fg-3">{model.observation.source === "initialize" ? "Initialization price" : "Indexed price"}</dt>
        <dd className="m-0 text-right text-pf-fg-1">{model.price.price ? <PriceText price={model.price.price} /> : "None indexed"}</dd>
      </div>
      <div className="flex justify-between gap-3">
        <dt className="text-pf-fg-3">Indexed swaps</dt>
        <dd className="m-0 text-right text-pf-fg-1">{formatCount(m.tradeCount)}</dd>
      </div>
      <p className="m-0 mt-1 text-pf-fg-3">A missing candle history does not prove that the pool never traded. Discovery only records what it indexed.</p>
    </dl>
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
    return <p className="pf-t-sm m-0 py-4 text-center text-pf-fg-3">Window metrics were not sent for this market.</p>;
  }

  const rows: { key: string; label: string; w: DiscoveryWindowMetrics }[] = [
    { key: "m5", label: "5m", w: windows.m5 },
    { key: "h1", label: "1h", w: windows.h1 },
  ];

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-0 border-collapse pf-t-sm">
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
                  <ChangeCell value={w.priceChangePct} reason={w.priceChangePct == null ? w.priceChangeReason ?? w.reason : null} />
                </td>
                <td className="px-2 py-2.5">
                  <MetricValue value={vol.value} reason={vol.reason} size="sm" />
                </td>
                <td className="px-2 py-2.5">
                  <MetricValue value={key === "h1" ? buys1h.value ?? buys.value : buys.value} reason={key === "h1" ? buys1h.reason ?? buys.reason : buys.reason} size="sm" />
                </td>
                <td className="px-2 py-2.5">
                  <MetricValue value={key === "h1" ? sells1h.value ?? sells.value : sells.value} reason={key === "h1" ? sells1h.reason ?? sells.reason : sells.reason} size="sm" />
                </td>
                <td className="px-2 py-2.5">
                  <MetricValue value={key === "h1" ? trades1h.value ?? trades.value : trades.value} reason={key === "h1" ? trades1h.reason ?? trades.reason : trades.reason} size="sm" />
                </td>
                <td className="px-2 py-2.5 pf-t-xs text-pf-fg-3" title={w.reason ?? undefined}>
                  {w.coverage}
                </td>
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
      <KV k="Venue" v={presentPoolDex(m)} />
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
      <KV k="Discovered" v={<ClientTime date={m.discoveredAt} />} />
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
  model,
  supply,
  priceProvenance,
  assetHref,
}: {
  m: DiscoveryMarketRow;
  chain: number;
  baseSymbol: string;
  model: TokenMetricsModel;
  supply: string | null;
  priceProvenance: PriceProvenanceSummary;
  assetHref: string;
}) {
  return (
    <div className="space-y-3">
      <dl className="grid gap-2 pf-t-sm sm:grid-cols-2">
        <KV k="Name" v={m.base.name || shortAddress(m.base.address)} />
        <KV k="Symbol" v={baseSymbol} />
        <KV k="Contract" v={<ExplorerLink value={m.base.address} kind="token" chainId={chain} />} />
        <KV k="Token detail" v={<Link href={assetHref} className={`text-pf-accent underline-offset-2 hover:underline ${FOCUS_RING}`}>Open token</Link>} />
        <KV k="Decimals" v={m.base.decimals ?? "—"} />
        <KV k="Total supply" v={supply != null ? formatDecimalString(supply) : "—"} />
        <KV k="Price" v={model.price.price ? <PriceText price={model.price.price} /> : "—"} />
        <KV k="Price provenance" v={<span data-price-provenance={priceProvenance.grade} title={priceProvenance.detail}>{priceProvenance.label}</span>} />
        <KV k="Price evidence" v={priceProvenance.observedAt ? <ClientTime date={priceProvenance.observedAt} /> : "—"} />
        {/* One FDV source: the metric model's gate (verified, timestamped price + supported supply). */}
        {model.fdv.status !== "unavailable" && model.fdv.value ? (
          <KV k="FDV (est.)" v={<span data-fdv="shown" title={model.fdv.basis}>{model.fdv.value}{model.fdv.sub ? <span className="text-pf-fg-3"> · {model.fdv.sub.replace(/^est\. · /, "")}</span> : null}</span>} />
        ) : (
          <KV k="FDV" v={<span data-fdv="suppressed" className="text-pf-na">{model.fdv.basis}</span>} />
        )}
      </dl>
      <Link href={assetHref} className={`pf-t-xs text-pf-accent hover:underline ${FOCUS_RING}`}>
        Other token markets →
      </Link>
    </div>
  );
}

function SideCell({ side }: { side: string }) {
  const s = side.toUpperCase();
  return <span className={cn("font-medium", s === "BUY" ? "text-pf-up" : s === "SELL" ? "text-pf-down" : "text-pf-fg-1")}>{s === "BUY" ? "Buy" : s === "SELL" ? "Sell" : side}</span>;
}

function swapPriceCell(s: DiscoverySwapRow, quoteSymbol: string) {
  if (s.priceUsd != null) return <PriceText price={{ value: s.priceUsd, unit: "usd" }} />;
  if (s.priceQuote) return <PriceText price={{ value: s.priceQuote, unit: "quote", symbol: quoteSymbol }} />;
  return <MetricValue value={null} reason="No indexed price for this trade." size="sm" />;
}

function missingTradeValue(reason: string) {
  return <MetricValue value={null} reason={reason} size="sm" />;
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
  emptyMessage,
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
  emptyMessage: string;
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
      setError("Could not load more trades. Existing rows were kept. No trades were invented.");
    } finally {
      setLoading(false);
    }
  }

  if (swaps.length === 0) {
    return <EmptyState compact title="No indexed trades" description={emptyMessage} />;
  }

  return (
    <div className="min-w-0 space-y-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-0 whitespace-nowrap border-collapse pf-t-xs">
          <caption className="sr-only">Indexed trades for this pool</caption>
          <thead>
            <tr className="border-b border-pf-line text-left pf-t-micro uppercase tracking-wider text-pf-fg-3">
              {["Time", "Side", "Price", "Amount", "USD value", "Wallet", "Tx"].map((h) => (
                <th key={h} scope="col" className="px-2 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {swaps.map((s) => {
              const amount = tokenAmount(s.baseAmount, m.base.decimals);
              const usd = amount != null && s.priceUsd != null ? formatUsd(mulPrice(amount, s.priceUsd)) : null;
              return (
                <tr key={s.id} className="border-b border-pf-line last:border-0">
                  <td className="px-2 py-2.5">
                    <ClientTime date={s.timestamp} />
                  </td>
                  <td className="px-2 py-2.5"><SideCell side={s.side} /></td>
                  <td className="px-2 py-2.5">{swapPriceCell(s, quoteSymbol)}</td>
                  <td className="px-2 py-2.5 font-mono tabular-nums">
                    {amount != null ? `${formatDecimalString(amount)} ${baseSymbol}` : missingTradeValue("Token amount unavailable for this trade.")}
                  </td>
                  <td className="px-2 py-2.5 font-mono tabular-nums">
                    {usd ?? missingTradeValue(s.priceUsd == null ? "USD value unavailable. This trade has no indexed USD price." : "USD value unavailable. Token amount could not be read.")}
                  </td>
                  <td className="px-2 py-2.5">
                    {s.trader ? <ExplorerLink value={s.trader} kind="address" chainId={chain} /> : missingTradeValue("Wallet unavailable for this trade.")}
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
          className="inline-flex h-9 items-center justify-center rounded-[var(--pf-radius)] border border-pf-line px-3 pf-t-xs font-medium text-pf-fg-2 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
          data-load-more-swaps="true"
        >
          {loading ? "Loading…" : "Load more trades"}
        </button>
      ) : null}
      {error ? (
        <p role="alert" className="pf-t-xs m-0 flex min-w-0 flex-wrap items-center gap-2 text-pf-down">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={loading || !cursor}
            className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent disabled:opacity-50"
          >
            Retry
          </button>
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
      <div className="flex flex-wrap items-center justify-end gap-1" role="group" aria-label="Large trade USD threshold">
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

      {filtered.unavailableReason ? (
        <UnavailableState title="Large trades unavailable" description={filtered.unavailableReason} compact />
      ) : filtered.trades.length === 0 ? (
        <EmptyState
          compact
          title="No large trades"
          description={filtered.emptyReason ?? `No large trades at or above $${thresholdUsd.toLocaleString("en-US")}.`}
        />
      ) : (
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full min-w-0 whitespace-nowrap border-collapse pf-t-xs">
            <caption className="sr-only">Indexed large trades for this pool</caption>
            <thead>
              <tr className="border-b border-pf-line text-left pf-t-micro uppercase tracking-wider text-pf-fg-3">
                {["Time", "Side", "Price", "Amount", "USD value", "Wallet", "Tx"].map((h) => (
                  <th key={h} scope="col" className="px-2 py-2 font-medium">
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
                    <td className="px-2 py-2.5"><SideCell side={s.side} /></td>
                    <td className="px-2 py-2.5">{swapPriceCell(s, quoteSymbol)}</td>
                    <td className="px-2 py-2.5 font-mono tabular-nums">
                      {amount != null ? `${formatDecimalString(amount)} ${baseSymbol}` : missingTradeValue("Token amount unavailable for this trade.")}
                    </td>
                    <td className="px-2 py-2.5 font-mono tabular-nums">
                      {notional != null ? formatUsd(notional) : missingTradeValue("USD value unavailable for this large trade.")}
                    </td>
                    <td className="px-2 py-2.5">
                      {s.trader ? <ExplorerLink value={s.trader} kind="address" chainId={chain} /> : missingTradeValue("Wallet unavailable for this trade.")}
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
  tokenHref,
}: {
  pools: DiscoveryMarketRow[];
  browseHref: string;
  tokenHref: string;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Link href={browseHref} className={`pf-t-xs text-pf-accent hover:underline ${FOCUS_RING}`}>
          Browse all pools →
        </Link>
        <Link href={tokenHref} className={`pf-t-xs text-pf-accent hover:underline ${FOCUS_RING}`}>
          Open token detail
        </Link>
      </div>
      {pools.length === 0 ? (
        <p className="pf-t-sm m-0 text-pf-fg-3">No other pools</p>
      ) : (
        <ul className="m-0 grid list-none gap-0 p-0 md:grid-cols-2">
          {pools.map((r) => {
            const href = discoveryMarketHref(r);
            return (
              <li key={r.marketKey} className="border-b border-pf-line last:border-0 md:odd:border-r">
                <Link href={href} className={`block min-w-0 px-3 py-3 pf-t-xs hover:bg-pf-ink-2 ${FOCUS_RING}`}>
                  <div className="flex justify-between gap-2">
                    <span className="text-pf-fg-1">
                      {presentPoolDex(r)} · {feeLabel(r.feeTier, r.venueId)}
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
