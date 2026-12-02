import { parseMarketKey } from "./identity";
import { CLASSIFICATION, PAIRFI_NATIVE_VENUE_ID } from "./constants";

function displaySymbol(asset: { symbol: string | null; normalizedAddress: string }): string {
  return asset.symbol || `${asset.normalizedAddress.slice(0, 6)}…${asset.normalizedAddress.slice(-4)}`;
}

export const PAIR_GRAPH_EMPTY_MESSAGE = "No active markets discovered for this asset yet.";
export const PAIR_GRAPH_FILTERED_MESSAGE = "No discovered markets match the current filters.";
export const PAIR_GRAPH_MALFORMED_MESSAGE = "Discovered market records for this asset could not be displayed.";

export const GRAPH_DEFAULT_COUNTERPARTIES = 8;
export const GRAPH_COUNTERPARTY_STEP = 8;
export const GRAPH_MAX_COUNTERPARTIES = 24;
export const GRAPH_LIST_PAGE_SIZE = 25;
export const GRAPH_VIEWBOX = { width: 900, height: 520 } as const;

export type VenueFilter = "all" | "pairfi-native" | "uniswap-v4" | "other";

export type GraphFilters = {
  venue: VenueFilter;
  activeOnly: boolean;
  minLiquidityUsd: number | null;
};

export type GraphAsset = {
  address: string;
  normalizedAddress: string;
  name: string | null;
  symbol: string | null;
  chainId?: number;
};

export type GraphNode = {
  address: string;
  symbol: string;
  name: string | null;
  isCenter: boolean;
  href: string;
  marketCount: number;
};

export type GraphEdge = {
  marketKey: string;
  chainId: number;
  venueId: string;
  poolId: string;
  poolAddress: string | null;
  venueName: string;
  venueLabel: string;
  classification: string;
  pair: string;
  status: string | null;
  feeTier: number | null;
  counterparty: { address: string; symbol: string; name: string | null };
  priceQuote: string | null;
  priceUsd: string | null;
  liquidity: string | null;
  liquidityUsd: string | null;
  volume24hUsd: string | null;
  tradeCount: number;
  createdAt: string | null;
  href: string;
};

export type LaidOutNode = GraphNode & { x: number; y: number; r: number };
export type LaidOutEdge = GraphEdge & { d: string; labelX: number; labelY: number };

export type PairGraphView = {
  center: GraphNode | null;
  notFound: boolean;
  empty: boolean;
  emptyMessage: string;
  skippedMalformed: number;
  skippedDuplicates: number;
  marketCount: number;
  filteredCount: number;
  visibleNodes: GraphNode[];
  hiddenNodeCount: number;
  canLoadMore: boolean;
  nextVisibleLimit: number;
  visibleEdges: GraphEdge[];
  listEdges: GraphEdge[];
  listHasMore: boolean;
  listNextOffset: number;
  layout: { nodes: LaidOutNode[]; edges: LaidOutEdge[]; width: number; height: number } | null;
  venueCounts: Record<VenueFilter, number>;
};

export function formatFeeTier(feeTier: number | null | undefined): string | null {
  if (feeTier == null || !Number.isFinite(feeTier) || feeTier <= 0) return null;
  // Uniswap V4 dynamic fee flag is 0x800000; never render that as a percent.
  if (feeTier >= 1_000_000) return null;
  const percent = feeTier / 10_000;
  if (percent >= 1) return `${percent.toFixed(0)}%`;
  if (percent >= 0.1) return `${percent.toFixed(1)}%`;
  return `${percent.toFixed(2)}%`;
}

export function shortPoolId(poolId: string): string {
  if (poolId.length <= 12) return poolId;
  return `${poolId.slice(0, 6)}…${poolId.slice(-4)}`;
}

export function compactEdgeCaption(edge: Pick<GraphEdge, "venueLabel" | "feeTier" | "pair" | "poolId">): string {
  const fee = formatFeeTier(edge.feeTier);
  return fee ? `${edge.venueLabel} ${fee}` : edge.venueLabel;
}

export function venueChipLabel(input: {
  classification?: string | null;
  venueName?: string | null;
  venueId?: string | null;
}): string {
  const raw = venueLabel(input);
  if (raw === "PAIRFI") return "DEXOMO";
  if (raw === "UNISWAP V4") return "Uniswap V4";
  if (raw === "UNISWAP V3") return "Uniswap V3";
  if (raw === "UNISWAP V2") return "Uniswap V2";
  return raw;
}

export function venueLabel(input: {
  classification?: string | null;
  venueName?: string | null;
  venueId?: string | null;
}): string {
  const classification = (input.classification ?? "").toUpperCase();
  const venueId = (input.venueId ?? "").toLowerCase();
  const name = (input.venueName ?? "").trim();
  const nameUpper = name.toUpperCase();
  if (classification === CLASSIFICATION.PAIRFI_NATIVE || venueId === PAIRFI_NATIVE_VENUE_ID || nameUpper === "PAIRFI") {
    return "PAIRFI";
  }
  if (classification === CLASSIFICATION.UNISWAP_V4 || venueId === "uniswap-v4" || nameUpper.includes("UNISWAP V4")) {
    return "UNISWAP V4";
  }
  if (venueId === "uniswap-v3" || nameUpper.includes("UNISWAP V3")) {
    return "UNISWAP V3";
  }
  if (venueId === "uniswap-v3" || nameUpper.includes("UNISWAP V3")) {
    return "UNISWAP V3";
  }
  if (classification === "UNISWAP_V2" || venueId === "uniswap-v2" || nameUpper.includes("UNISWAP V2")) {
    return "UNISWAP V2";
  }
  if (name) return nameUpper;
  if (venueId) return venueId.replace(/-/g, " ").toUpperCase();
  return "DEX";
}

export function discoveryMarketHref(chainId: number, venueId: string, poolId: string): string {
  return `/discovery/markets/${chainId}/${encodeURIComponent(venueId)}/${encodeURIComponent(poolId)}`;
}

export function pairGraphHref(address: string, base: "discovery" | "assets" = "discovery"): string {
  const normalized = extractAddress(address) ?? address.toLowerCase();
  return base === "assets" ? `/assets/${normalized}/graph` : `/discovery/assets/${normalized}/graph`;
}

export function discoveryAssetHref(address: string): string {
  const normalized = extractAddress(address) ?? address.toLowerCase();
  return `/discovery/assets/${normalized}`;
}

export function extractAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = value.toLowerCase().match(/0x[0-9a-f]{40}/);
  return match ? match[0] : null;
}

export function numericAmount(value: string | number | null | undefined): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function parseGraphFilters(sp: { get(name: string): string | null }): GraphFilters {
  const venueRaw = sp.get("venue");
  const venue: VenueFilter =
    venueRaw === "pairfi-native" || venueRaw === "uniswap-v4" || venueRaw === "other" ? venueRaw : "all";
  const minRaw = sp.get("minLiq");
  const minParsed = minRaw ? Number(minRaw) : NaN;
  const minLiquidityUsd = Number.isFinite(minParsed) && minParsed > 0 ? minParsed : null;
  return {
    venue,
    activeOnly: sp.get("active") === "1",
    minLiquidityUsd,
  };
}

export function parseVisibleLimit(raw: string | null | undefined): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return GRAPH_DEFAULT_COUNTERPARTIES;
  return Math.min(GRAPH_MAX_COUNTERPARTIES, Math.max(GRAPH_DEFAULT_COUNTERPARTIES, Math.floor(n)));
}

export function parseListOffset(raw: string | null | undefined): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

export function matchesVenueFilter(edge: Pick<GraphEdge, "venueId" | "classification">, venue: VenueFilter): boolean {
  if (venue === "all") return true;
  const isPairFi = edge.venueId === PAIRFI_NATIVE_VENUE_ID || edge.classification === CLASSIFICATION.PAIRFI_NATIVE;
  const isV4 = edge.venueId === "uniswap-v4" || edge.classification === CLASSIFICATION.UNISWAP_V4;
  if (venue === "pairfi-native") return isPairFi;
  if (venue === "uniswap-v4") return isV4;
  return !isPairFi && !isV4;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function readAsset(raw: unknown, fallbackChainId?: number): GraphAsset | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const address = extractAddress(rec.address) ?? extractAddress(rec.normalizedAddress);
  if (!address) return null;
  return {
    address,
    normalizedAddress: extractAddress(rec.normalizedAddress) ?? address,
    name: typeof rec.name === "string" ? rec.name : null,
    symbol: typeof rec.symbol === "string" ? rec.symbol : null,
    chainId: asNumber(rec.chainId) ?? fallbackChainId,
  };
}

export function normalizeRelationships(
  raw: unknown,
  routeBase: "discovery" | "assets" = "discovery",
): {
  center: GraphNode | null;
  edges: GraphEdge[];
  skippedMalformed: number;
  skippedDuplicates: number;
  marketCount: number;
  notFound: boolean;
} {
  const rec = asRecord(raw);
  if (!rec) return { center: null, edges: [], skippedMalformed: 0, skippedDuplicates: 0, marketCount: 0, notFound: true };
  const asset = readAsset(rec.asset);
  if (!asset) {
    return { center: null, edges: [], skippedMalformed: 0, skippedDuplicates: 0, marketCount: 0, notFound: true };
  }
  const centerSymbol = displaySymbol({ symbol: asset.symbol, normalizedAddress: asset.normalizedAddress });
  const center: GraphNode = {
    address: asset.address,
    symbol: centerSymbol,
    name: asset.name,
    isCenter: true,
    href: routeBase === "assets" ? `/assets/${asset.address}` : discoveryAssetHref(asset.address),
    marketCount: asNumber(rec.marketCount) ?? 0,
  };
  const rows = Array.isArray(rec.relationships) ? rec.relationships : [];
  const seen = new Set<string>();
  const edges: GraphEdge[] = [];
  let skippedMalformed = 0;
  let skippedDuplicates = 0;

  for (const row of rows) {
    const rel = asRecord(row);
    if (!rel) {
      skippedMalformed += 1;
      continue;
    }
    const parsed = parseMarketKey(asString(rel.marketKey) ?? "");
    const chainId = asNumber(rel.chainId) ?? parsed?.chainId ?? null;
    const venueId = asString(rel.venueId) ?? parsed?.venueId ?? null;
    const poolId = (asString(rel.poolId) ?? parsed?.poolId ?? "").toLowerCase();
    const counterparty = readAsset(rel.quoteAsset, chainId ?? undefined);
    if (chainId == null || !venueId || !poolId || !counterparty) {
      skippedMalformed += 1;
      continue;
    }
    if (counterparty.address === asset.address) {
      skippedMalformed += 1;
      continue;
    }
    const marketKey = asString(rel.marketKey) ?? `${chainId}:${venueId}:${poolId}`;
    const identity = `${chainId}:${venueId}:${poolId}`;
    if (seen.has(marketKey) || seen.has(identity)) {
      skippedDuplicates += 1;
      continue;
    }
    seen.add(marketKey);
    seen.add(identity);
    const classification = asString(rel.classification) ?? "";
    const venueName = asString(rel.venueName) ?? venueId;
    const counterSymbol = displaySymbol({
      symbol: counterparty.symbol,
      normalizedAddress: counterparty.normalizedAddress,
    });
    edges.push({
      marketKey,
      chainId,
      venueId,
      poolId,
      poolAddress: asString(rel.poolAddress),
      venueName,
      venueLabel: venueLabel({ classification, venueName, venueId }),
      classification,
      pair: asString(rel.pair) ?? `${centerSymbol}/${counterSymbol}`,
      status: asString(rel.status),
      feeTier: asNumber(rel.feeTier),
      counterparty: { address: counterparty.address, symbol: counterSymbol, name: counterparty.name },
      priceQuote: asString(rel.priceQuote),
      priceUsd: asString(rel.priceUsd),
      liquidity: asString(rel.liquidity),
      liquidityUsd: asString(rel.liquidityUsd),
      volume24hUsd: asString(rel.volume24hUsd),
      tradeCount: asNumber(rel.tradeCount) ?? 0,
      createdAt: asString(rel.createdAt),
      href: discoveryMarketHref(chainId, venueId, poolId),
    });
  }

  return {
    center,
    edges,
    skippedMalformed,
    skippedDuplicates,
    marketCount: asNumber(rec.marketCount) ?? edges.length,
    notFound: false,
  };
}

export function filterEdges(edges: GraphEdge[], filters: GraphFilters): GraphEdge[] {
  return edges.filter((edge) => {
    if (!matchesVenueFilter(edge, filters.venue)) return false;
    if (filters.activeOnly && edge.status && edge.status !== "ACTIVE") return false;
    if (filters.minLiquidityUsd != null) {
      const liq = numericAmount(edge.liquidityUsd);
      if (liq == null || liq < filters.minLiquidityUsd) return false;
    }
    return true;
  });
}

export function compareEdges(a: GraphEdge, b: GraphEdge): number {
  const liq = (numericAmount(b.liquidityUsd) ?? -1) - (numericAmount(a.liquidityUsd) ?? -1);
  if (liq !== 0) return liq;
  const vol = (numericAmount(b.volume24hUsd) ?? -1) - (numericAmount(a.volume24hUsd) ?? -1);
  if (vol !== 0) return vol;
  const created = Date.parse(b.createdAt ?? "") - Date.parse(a.createdAt ?? "");
  if (Number.isFinite(created) && created !== 0) return created;
  return a.marketKey.localeCompare(b.marketKey);
}

export function groupByCounterparty(edges: GraphEdge[]): Map<string, GraphEdge[]> {
  const groups = new Map<string, GraphEdge[]>();
  for (const edge of edges) {
    const list = groups.get(edge.counterparty.address) ?? [];
    list.push(edge);
    groups.set(edge.counterparty.address, list);
  }
  for (const list of groups.values()) list.sort(compareEdges);
  return groups;
}

function counterpartyScore(edges: GraphEdge[]): number {
  return edges.reduce((max, edge) => Math.max(max, numericAmount(edge.liquidityUsd) ?? 0), 0);
}

export function selectVisibleCounterparties(
  groups: Map<string, GraphEdge[]>,
  limit: number,
): { visible: string[]; hidden: number } {
  const ranked = [...groups.entries()].sort((a, b) => {
    const score = counterpartyScore(b[1]) - counterpartyScore(a[1]);
    if (score !== 0) return score;
    if (b[1].length !== a[1].length) return b[1].length - a[1].length;
    return a[1][0]!.counterparty.symbol.localeCompare(b[1][0]!.counterparty.symbol);
  });
  const cap = Math.max(0, Math.min(limit, GRAPH_MAX_COUNTERPARTIES));
  return {
    visible: ranked.slice(0, cap).map(([address]) => address),
    hidden: Math.max(0, ranked.length - cap),
  };
}

function shortenSegment(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  startR: number,
  endR: number,
): { x1: number; y1: number; x2: number; y2: number } {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  return {
    x1: x1 + (dx / len) * startR,
    y1: y1 + (dy / len) * startR,
    x2: x2 - (dx / len) * endR,
    y2: y2 - (dy / len) * endR,
  };
}

export function quadraticEdgePath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  index: number,
  total: number,
): { d: string; labelX: number; labelY: number } {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const offset = total <= 1 ? 0 : (index - (total - 1) / 2) * 74;
  const cpx = mx + nx * offset;
  const cpy = my + ny * offset;
  return {
    d: `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cpx.toFixed(1)} ${cpy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`,
    labelX: 0.25 * x1 + 0.5 * cpx + 0.25 * x2,
    labelY: 0.25 * y1 + 0.5 * cpy + 0.25 * y2,
  };
}

export function layoutPairGraph(
  center: GraphNode,
  counterparties: GraphNode[],
  edges: GraphEdge[],
  size = GRAPH_VIEWBOX,
): { nodes: LaidOutNode[]; edges: LaidOutEdge[]; width: number; height: number } {
  const cx = size.width / 2;
  const cy = size.height / 2;
  const radius = Math.min(size.width, size.height) * 0.34;
  const centerR = 42;
  const nodeR = 32;
  const positions = new Map<string, { x: number; y: number; r: number }>();
  positions.set(center.address, { x: cx, y: cy, r: centerR });
  counterparties.forEach((node, index, all) => {
    const angle = all.length === 1 ? 0 : -Math.PI / 2 + (2 * Math.PI * index) / all.length;
    positions.set(node.address, {
      x: cx + radius * Math.cos(angle),
      y: cy + radius * Math.sin(angle),
      r: nodeR,
    });
  });

  const grouped = groupByCounterparty(edges);
  const laidEdges: LaidOutEdge[] = [];
  for (const [address, list] of grouped) {
    const from = positions.get(center.address);
    const to = positions.get(address);
    if (!from || !to) continue;
    list.forEach((edge, index) => {
      const shortened = shortenSegment(from.x, from.y, to.x, to.y, from.r + 4, to.r + 4);
      const path = quadraticEdgePath(shortened.x1, shortened.y1, shortened.x2, shortened.y2, index, list.length);
      laidEdges.push({ ...edge, ...path });
    });
  }

  const nodes: LaidOutNode[] = [
    { ...center, ...positions.get(center.address)!, r: centerR },
    ...counterparties.map((node) => ({ ...node, ...positions.get(node.address)!, r: nodeR })),
  ];

  return { nodes, edges: laidEdges, width: size.width, height: size.height };
}

export function buildPairGraphView(input: {
  response: unknown;
  filters: GraphFilters;
  visibleLimit?: number;
  listOffset?: number;
  listPageSize?: number;
  routeBase?: "discovery" | "assets";
}): PairGraphView {
  const routeBase = input.routeBase ?? "discovery";
  const visibleLimit = input.visibleLimit ?? GRAPH_DEFAULT_COUNTERPARTIES;
  const listPageSize = input.listPageSize ?? GRAPH_LIST_PAGE_SIZE;
  const listOffset = input.listOffset ?? 0;
  const normalized = normalizeRelationships(input.response, routeBase);
  if (normalized.notFound || !normalized.center) {
    return {
      center: null,
      notFound: true,
      empty: true,
      emptyMessage: "Asset not found in the discovery index.",
      skippedMalformed: normalized.skippedMalformed,
      skippedDuplicates: normalized.skippedDuplicates,
      marketCount: 0,
      filteredCount: 0,
      visibleNodes: [],
      hiddenNodeCount: 0,
      canLoadMore: false,
      nextVisibleLimit: GRAPH_DEFAULT_COUNTERPARTIES,
      visibleEdges: [],
      listEdges: [],
      listHasMore: false,
      listNextOffset: 0,
      layout: null,
      venueCounts: { all: 0, "pairfi-native": 0, "uniswap-v4": 0, other: 0 },
    };
  }

  const venueCounts: Record<VenueFilter, number> = {
    all: normalized.edges.length,
    "pairfi-native": normalized.edges.filter((e) => matchesVenueFilter(e, "pairfi-native")).length,
    "uniswap-v4": normalized.edges.filter((e) => matchesVenueFilter(e, "uniswap-v4")).length,
    other: normalized.edges.filter((e) => matchesVenueFilter(e, "other")).length,
  };

  const filtered = filterEdges(normalized.edges, input.filters).sort(compareEdges);
  const groups = groupByCounterparty(filtered);
  const selected = selectVisibleCounterparties(groups, visibleLimit);
  const visibleNodes: GraphNode[] = selected.visible.map((address) => {
    const list = groups.get(address)!;
    const sample = list[0]!;
    return {
      address,
      symbol: sample.counterparty.symbol,
      name: sample.counterparty.name,
      isCenter: false,
      href: pairGraphHref(address, routeBase),
      marketCount: list.length,
    };
  });
  const visibleSet = new Set(selected.visible);
  const visibleEdges = filtered.filter((edge) => visibleSet.has(edge.counterparty.address));
  const listEdges = filtered.slice(listOffset, listOffset + listPageSize);
  const empty = filtered.length === 0;
  const emptyMessage =
    normalized.edges.length === 0 && normalized.skippedMalformed > 0 && normalized.marketCount > 0
      ? PAIR_GRAPH_MALFORMED_MESSAGE
      : normalized.edges.length === 0
        ? PAIR_GRAPH_EMPTY_MESSAGE
        : PAIR_GRAPH_FILTERED_MESSAGE;

  return {
    center: { ...normalized.center, marketCount: filtered.length },
    notFound: false,
    empty,
    emptyMessage,
    skippedMalformed: normalized.skippedMalformed,
    skippedDuplicates: normalized.skippedDuplicates,
    marketCount: normalized.marketCount,
    filteredCount: filtered.length,
    visibleNodes,
    hiddenNodeCount: selected.hidden,
    canLoadMore: selected.hidden > 0 && visibleLimit < GRAPH_MAX_COUNTERPARTIES,
    nextVisibleLimit: Math.min(GRAPH_MAX_COUNTERPARTIES, visibleLimit + GRAPH_COUNTERPARTY_STEP),
    visibleEdges,
    listEdges,
    listHasMore: listOffset + listEdges.length < filtered.length,
    listNextOffset: listOffset + listEdges.length,
    layout: empty ? null : layoutPairGraph(normalized.center, visibleNodes, visibleEdges),
    venueCounts,
  };
}
