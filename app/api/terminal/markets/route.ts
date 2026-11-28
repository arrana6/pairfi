import type { NextRequest } from "next/server";
import { withPublicRateLimit } from "@/lib/http/public-rate-limit";
import { error, json } from "@/lib/api/serialize";
import { listHomeMarkets } from "@/lib/home/markets";
import { parseCatalogBounds, parseHomeBoard } from "@/lib/home/ranking";
import { getDiscoveryMarket } from "@/lib/discovery/queries";
import { oracleConfigured } from "@/lib/discovery/remote";
import { prisma } from "@/lib/db";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { hostedEnvironment } from "@/lib/server/hosted-environment";
import { discoveryPriceCoverage } from "@/lib/discovery/health";
import { readDiscoveryHeadBlock } from "@/lib/discovery/indexer-freshness";
import { identityFromHomeRow, matchesChain, parseListFilter, provenance, type Freshness, type Provenance } from "@/lib/markets/integration";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Sequential ranked boards need at most 4.5s Native + 4.8s Discovery, plus
// framework/serialization overhead. The first All page uses parallel budgets.
export const maxDuration = 15;
const headers = { "Cache-Control": "no-store" };
const V3_NOT_INDEXED = "Uniswap V3 is not in the live Discovery indexer.";
const LIVE_INDEXER_VENUES = ["uniswap-v2", "uniswap-v4"] as const;

type IndexerVenueStatus = {
  lastBlock: string | null;
  updatedAt: string | null;
  freshness: Freshness;
};

type TerminalIndexerStatus = {
  chainId: number;
  readOnly: true;
  tradingEnabled: false;
  venues: Record<(typeof LIVE_INDEXER_VENUES)[number], IndexerVenueStatus>;
};

function unavailableIndexer(): TerminalIndexerStatus {
  const venue = { lastBlock: null, updatedAt: null, freshness: "unavailable" as const };
  return {
    chainId: ROBINHOOD_CHAIN_ID,
    readOnly: true,
    tradingEnabled: false,
    venues: { "uniswap-v2": { ...venue }, "uniswap-v4": { ...venue } },
  };
}

/** Checkpoint read only. No chain RPC. A failed or skipped read is never fresh. */
async function readTerminalIndexerStatus(): Promise<TerminalIndexerStatus> {
  if (hostedEnvironment() || process.env.PAIRFI_NATIVE_API_URL || oracleConfigured()) return unavailableIndexer();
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
    return { chainId: ROBINHOOD_CHAIN_ID, readOnly: true, tradingEnabled: false, venues };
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

/** Chainwide Terminal board. Reuses the existing native + discovery ranking. */
async function publicGET(req: NextRequest) {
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
        indexer: await readTerminalIndexerStatus(),
        meta: listProvenance({
          chainId: filter.chainId,
          sources: ["discovery-index"],
          warnings: market ? [] : [`Missing market ${filter.exact.marketKey}`],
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
    const warnings = [filter.warning, listed.nativeError, listed.discoveryError, listed.rankingError].filter((item): item is string => Boolean(item));
    const markets = listed.markets.filter((row) => matchesChain(row.chainId, filter)).map((row) => {
      const identity = identityFromHomeRow(row);
      if (!identity) warnings.push(`Market ${row.id} has no validated chain, venue, and pool identity.`);
      const liquidityUsd = row.venueId === "uniswap-v4" ? null : row.liquidityUsd;
      return { ...row, identity, liquidityUsd };
    });
    const indexer = await readTerminalIndexerStatus();
    const freshness = indexerFreshness(indexer, filter.includeDiscovery, filter.venue);
    const listedMeta = listProvenance({
      chainId: filter.chainId,
      sources: sourcesFor(listed.pairFiCount, listed.discoveryCount),
      warnings,
      available: !(markets.length === 0 && (listed.nativeError || listed.discoveryError)),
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
