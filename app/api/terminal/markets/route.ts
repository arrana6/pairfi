import type { NextRequest } from "next/server";
import { withPublicRateLimit } from "@/lib/http/public-rate-limit";
import { error, json } from "@/lib/api/serialize";
import { listHomeMarkets } from "@/lib/home/markets";
import { parseCatalogBounds, parseHomeBoard } from "@/lib/home/ranking";
import { getDiscoveryMarket } from "@/lib/discovery/queries";
import { oracleConfigured, oracleRead } from "@/lib/discovery/remote";
import { prisma } from "@/lib/db";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { hostedEnvironment } from "@/lib/server/hosted-environment";
import { classifyDiscoveryFreshness, discoveryPriceCoverage } from "@/lib/discovery/health";
import { readDiscoveryHeadBlock } from "@/lib/discovery/indexer-freshness";
import { identityFromHomeRow, matchesChain, parseListFilter, provenance, type Freshness, type Provenance } from "@/lib/markets/integration";
import { visualFixtureEnabled, visualFixtureTerminal } from "@/lib/dev/visual-fixture";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Sequential ranked boards need at most 4.5s Native + 4.8s Discovery, plus
// framework/serialization overhead. The first All page uses parallel budgets.
export const maxDuration = 15;
const headers = { "Cache-Control": "no-store" };
const V3_NOT_INDEXED = "Uniswap V3 is not in the live Discovery indexer.";
const LIVE_INDEXER_VENUES = ["uniswap-v2", "uniswap-v4"] as const;
/** Discovery's own record of the chain head it last read. Evidence only while its checkpoint is fresh. */
const DISCOVERY_HEAD_CHECKPOINT = "chain-head";

type IndexerVenueStatus = {
  lastBlock: string | null;
  updatedAt: string | null;
  freshness: Freshness;
};

/**
 * Where the checkpoints came from. "connected" means the Discovery API answered /status; it says
 * nothing about freshness, which is judged only from the returned checkpoint timestamps.
 */
type IndexerConnection = "local" | "connected" | "unconfigured" | "unreachable" | "not-requested";

type TerminalIndexerStatus = {
  chainId: number;
  readOnly: true;
  tradingEnabled: false;
  source: "discovery-api" | "local-checkpoints";
  connection: IndexerConnection;
  venues: Record<(typeof LIVE_INDEXER_VENUES)[number], IndexerVenueStatus>;
};

function unavailableIndexer(
  source: TerminalIndexerStatus["source"] = "local-checkpoints",
  connection: IndexerConnection = "local",
): TerminalIndexerStatus {
  const venue = { lastBlock: null, updatedAt: null, freshness: "unavailable" as const };
  return {
    chainId: ROBINHOOD_CHAIN_ID,
    readOnly: true,
    tradingEnabled: false,
    source,
    connection,
    venues: { "uniswap-v2": { ...venue }, "uniswap-v4": { ...venue } },
  };
}

function checkpointBlock(value: unknown): bigint | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === "string" && /^\d{1,30}$/.test(value)) return BigInt(value);
  return null;
}

function checkpointTime(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Hosted index status from the authenticated Discovery /status read (server-side client only).
 * HTTP 200 is not "live": each venue is fresh only when its checkpoint is inside the freshness
 * window AND Discovery's own chain-head checkpoint is fresh AND the venue is within the live lag of
 * that head. Old checkpoints are stale (historical); missing ones are unknown.
 */
async function readRemoteIndexerStatus(): Promise<TerminalIndexerStatus> {
  if (!oracleConfigured() || !process.env.PAIRFI_DISCOVERY_API_TOKEN) return unavailableIndexer("discovery-api", "unconfigured");
  let raw: unknown;
  try {
    raw = await oracleRead<unknown>("status");
  } catch {
    return unavailableIndexer("discovery-api", "unreachable");
  }
  const body = raw && typeof raw === "object" ? (raw as { chainId?: unknown; checkpoints?: unknown }) : null;
  // A malformed or foreign-chain body is not usable evidence for chain 4663.
  if (!body || body.chainId !== ROBINHOOD_CHAIN_ID || !Array.isArray(body.checkpoints)) {
    return unavailableIndexer("discovery-api", "unreachable");
  }
  const checkpoints = new Map<string, { lastBlock: bigint | null; updatedAt: string | null }>();
  for (const item of body.checkpoints) {
    if (!item || typeof item !== "object") continue;
    const row = item as { venueId?: unknown; lastBlock?: unknown; updatedAt?: unknown };
    if (typeof row.venueId !== "string") continue;
    checkpoints.set(row.venueId, { lastBlock: checkpointBlock(row.lastBlock), updatedAt: checkpointTime(row.updatedAt) });
  }
  const now = Date.now();
  const head = checkpoints.get(DISCOVERY_HEAD_CHECKPOINT);
  const headFresh = head?.updatedAt != null &&
    classifyDiscoveryFreshness({ databaseOpened: true, updatedAt: [head.updatedAt], nowMs: now }) === "fresh";
  const headBlock = headFresh ? head?.lastBlock ?? null : null;
  const venues = {} as TerminalIndexerStatus["venues"];
  for (const venueId of LIVE_INDEXER_VENUES) {
    const row = checkpoints.get(venueId);
    if (!row || row.updatedAt == null || row.lastBlock == null) {
      venues[venueId] = { lastBlock: row?.lastBlock?.toString() ?? null, updatedAt: row?.updatedAt ?? null, freshness: "unknown" };
      continue;
    }
    venues[venueId] = {
      lastBlock: row.lastBlock.toString(),
      updatedAt: row.updatedAt,
      freshness: discoveryPriceCoverage({ databaseOpened: true, updatedAt: row.updatedAt, lastBlock: row.lastBlock, headBlock, nowMs: now }).freshness,
    };
  }
  return { chainId: ROBINHOOD_CHAIN_ID, readOnly: true, tradingEnabled: false, source: "discovery-api", connection: "connected", venues };
}

/** Checkpoint read only. No chain RPC. A failed or skipped read is never fresh. */
async function readTerminalIndexerStatus(includeDiscovery = true): Promise<TerminalIndexerStatus> {
  // Hosted runtimes never open a local database: their status comes from the Discovery API,
  // read only when the board includes Discovery rows (a 46630-only board spends no request).
  if (hostedEnvironment() || process.env.PAIRFI_NATIVE_API_URL || oracleConfigured()) {
    return includeDiscovery ? readRemoteIndexerStatus() : unavailableIndexer("discovery-api", "not-requested");
  }
  try {
    const rows = await prisma.discoveryIndexerState.findMany({
      where: { chainId: ROBINHOOD_CHAIN_ID, venueId: { in: [...LIVE_INDEXER_VENUES] } },
      select: { venueId: true, lastBlock: true, updatedAt: true },
    });
    const now = Date.now();
    const head = await readDiscoveryHeadBlock(now);
    const byVenue = new Map(rows.map((row) => [row.venueId, row]));
    const venues = {} as TerminalIndexerStatus["venues"];
    for (const venueId of LIVE_INDEXER_VENUES) {
      const row = byVenue.get(venueId);
      if (!row) {
        venues[venueId] = { lastBlock: null, updatedAt: null, freshness: "unknown" };
        continue;
      }
      const updatedAt = row.updatedAt.toISOString();
      venues[venueId] = {
        lastBlock: row.lastBlock.toString(),
        updatedAt,
        freshness: discoveryPriceCoverage({
          databaseOpened: true,
          updatedAt: row.updatedAt,
          lastBlock: row.lastBlock,
          headBlock: head,
          nowMs: now,
        }).freshness,
      };
    }
    return { chainId: ROBINHOOD_CHAIN_ID, readOnly: true, tradingEnabled: false, source: "local-checkpoints", connection: "local", venues };
  } catch {
    return unavailableIndexer();
  }
}

function indexerFreshness(indexer: TerminalIndexerStatus, includeDiscovery: boolean, venue: string | null): Freshness {
  if (!includeDiscovery) return "unknown";
  const rows = venue === "uniswap-v2" || venue === "uniswap-v4"
    ? [indexer.venues[venue]]
    : [indexer.venues["uniswap-v2"], indexer.venues["uniswap-v4"]];
  if (rows.some((row) => row.freshness === "unavailable")) return "unavailable";
  if (rows.some((row) => row.freshness === "stale")) return "stale";
  if (rows.some((row) => row.freshness === "unknown")) return "unknown";
  return "fresh";
}

function indexerAsOf(indexer: TerminalIndexerStatus, venue: string | null): string | null {
  const rows = venue === "uniswap-v2" || venue === "uniswap-v4"
    ? [indexer.venues[venue]]
    : [indexer.venues["uniswap-v2"], indexer.venues["uniswap-v4"]];
  return rows.map((row) => row.updatedAt).filter((item): item is string => Boolean(item)).sort()[0] ?? null;
}

const utcMinute = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

/** One honest status line for Discovery-API index evidence. Local checkpoint reads keep their existing notes. */
function indexerWarning(indexer: TerminalIndexerStatus, freshness: Freshness, includeDiscovery: boolean, venue: string | null): string | null {
  if (!includeDiscovery || indexer.source !== "discovery-api") return null;
  if (indexer.connection === "unconfigured") return "Discovery index is not configured in this environment, so index status is unavailable.";
  if (indexer.connection === "unreachable") return "Discovery index status could not be read, so index freshness is unavailable.";
  if (freshness === "stale") {
    const asOf = indexerAsOf(indexer, venue);
    return asOf
      ? `Historical Discovery snapshot: indexer checkpoints last updated ${utcMinute(asOf)}. Prices, liquidity and volume are not live.`
      : "Historical Discovery snapshot: prices, liquidity and volume are not live.";
  }
  if (freshness === "unknown") return "Discovery checkpoints are missing or incomplete, so index freshness cannot be certified.";
  return null;
}

/** Chainwide Terminal board. Reuses the existing native + discovery ranking. */
async function publicGET(req: NextRequest) {
  if (visualFixtureEnabled()) return json(visualFixtureTerminal(req.nextUrl.searchParams), { headers });
  const sp = req.nextUrl.searchParams;
  const parsed = parseListFilter({
    surface: "terminal",
    chainId: sp.get("chainId"),
    venue: sp.get("venue"),
    poolId: sp.get("poolId"),
  });
  if (!parsed.ok) return error(parsed.message, 400);
  const bounds = parseCatalogBounds({
    minLiq: sp.get("minLiq"),
    maxLiq: sp.get("maxLiq"),
    minVol: sp.get("minVol"),
    maxVol: sp.get("maxVol"),
    active: sp.get("active"),
  });
  if (!bounds.ok) return error(bounds.message, 400);
  const filter = parsed.filter;
  try {
    if (filter.venue === "uniswap-v3") {
      const indexer = await readTerminalIndexerStatus();
      const warnings = [V3_NOT_INDEXED, filter.warning].filter((item): item is string => Boolean(item));
      return json({
        markets: [],
        count: null,
        nextOffset: null,
        pairFiCount: 0,
        discoveryCount: null,
        discoveryError: null,
        nativeError: null,
        board: parseHomeBoard(sp.get("board")),
        venue: "uniswap-v3",
        chainId: filter.chainId,
        warning: V3_NOT_INDEXED,
        indexer,
        meta: listProvenance({
          chainId: filter.chainId,
          sources: [],
          warnings,
          available: false,
          asOf: null,
        }),
      }, { headers });
    }
    if (filter.exact?.kind === "external" && filter.exact.poolId) {
      const market = await getDiscoveryMarket(filter.exact.chainId, filter.exact.venueId, filter.exact.poolId);
      const loaded = market as { marketKey?: string; pair?: string; chainId?: number; venueId?: string; poolId?: string; liquidityUsd?: string | null } | null;
      const view = loaded?.venueId === "uniswap-v4" ? { ...loaded, liquidityUsd: null } : loaded;
      const identity = view?.marketKey ? identityFromHomeRow({
        id: `discovery:${view.marketKey}`,
        source: "discovery",
        chainId: view.chainId ?? filter.exact.chainId,
        venueId: view.venueId ?? filter.exact.venueId,
        venueLabel: filter.exact.venueLabel,
        pair: view.pair ?? "",
      }) : null;
      const exactIndexer = await readTerminalIndexerStatus();
      const exactVenue = filter.exact.venueId;
      const exactNote = indexerWarning(exactIndexer, indexerFreshness(exactIndexer, true, exactVenue), true, exactVenue);
      return json({
        markets: identity ? [{ ...view, identity }] : [],
        count: identity ? 1 : 0,
        nextOffset: null,
        pairFiCount: 0,
        discoveryCount: identity ? 1 : 0,
        discoveryError: market ? null : "Market not found",
        nativeError: null,
        board: sp.get("board") ?? "all",
        venue: filter.venue,
        chainId: filter.chainId,
        indexer: exactIndexer,
        meta: listProvenance({
          chainId: filter.chainId,
          sources: ["discovery-index"],
          warnings: [market ? null : `Missing market ${filter.exact.marketKey}`, exactNote].filter((item): item is string => Boolean(item)),
          available: Boolean(market),
          asOf: null,
        }),
      }, { headers });
    }
    const listed = await listHomeMarkets({
      board: sp.get("board"),
      venue: filter.queryVenue ?? sp.get("venue"),
      offset: Number(sp.get("offset") ?? 0),
      limit: Number(sp.get("limit") ?? 25),
      previewHost: new URL(req.url).host,
      includeNative: filter.includeNative,
      includeDiscovery: filter.includeDiscovery,
      bounds: bounds.bounds,
    });
    const warnings = [filter.warning, listed.nativeError, listed.discoveryError, listed.rankingError, listed.filterError].filter((item): item is string => Boolean(item));
    const markets = listed.markets.filter((row) => matchesChain(row.chainId, filter)).map((row) => {
      const identity = identityFromHomeRow(row);
      if (!identity) warnings.push(`Market ${row.id} has no validated chain, venue, and pool identity.`);
      const liquidityUsd = row.venueId === "uniswap-v4" ? null : row.liquidityUsd;
      return { ...row, identity, liquidityUsd };
    });
    const indexer = await readTerminalIndexerStatus(filter.includeDiscovery);
    const freshness = indexerFreshness(indexer, filter.includeDiscovery, filter.venue);
    const indexNote = indexerWarning(indexer, freshness, filter.includeDiscovery, filter.venue);
    if (indexNote) warnings.unshift(indexNote);
    const listedMeta = listProvenance({
      chainId: filter.chainId,
      sources: sourcesFor(listed.pairFiCount, listed.discoveryCount),
      warnings,
      available: !listed.filterError && !(markets.length === 0 && (listed.nativeError || listed.discoveryError)),
      incomplete: markets.some((row) => row.metricsCoverage === "incomplete"),
      asOf: null,
    });
    return json({
      ...listed,
      markets,
      venue: filter.venue && filter.venue !== "all" ? filter.venue : listed.venue,
      chainId: filter.chainId,
      indexer,
      meta: {
        ...listedMeta,
        freshness,
        asOf: freshness === "fresh" || freshness === "stale" ? indexerAsOf(indexer, filter.venue) : null,
      },
    }, { headers });
  } catch {
    const response = error("Terminal markets are unavailable.", 503);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}

export const GET = withPublicRateLimit("markets", publicGET);

function sourcesFor(nativeCount: number | null, discoveryCount: number | null): string[] {
  const sources: string[] = [];
  if ((nativeCount ?? 0) > 0) sources.push("pairfi");
  if ((discoveryCount ?? 0) > 0) sources.push("discovery-index");
  return sources;
}

function listProvenance(input: {
  chainId: number | null;
  sources: string[];
  warnings: string[];
  available: boolean;
  incomplete?: boolean;
  asOf: string | null;
}): Provenance {
  return provenance({
    chainId: input.chainId,
    sources: input.sources,
    warnings: input.warnings,
    available: input.available,
    coverage: !input.available ? "unavailable" : input.incomplete ? "incomplete" : "complete",
    asOf: input.asOf,
  });
}
