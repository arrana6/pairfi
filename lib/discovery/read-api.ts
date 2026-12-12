/**
 * Read-side fields for the Discovery API. A missing contract table is
 * not_loaded, not a zero count. Historical reserves are not live liquidity.
 */
import { DISCOVERY_HEAD_PUBLICATION_ENABLED } from "@/lib/discovery/head-publication";
import { livePollerEnabled, discoveryVenueRegistry } from "@/lib/discovery/venue-registry";
import type { Sql } from "@/lib/discovery/contract-pg";

export type ContractCoverageRead = {
  coverage: "not_loaded" | "unavailable" | "none" | "top_level_only" | "incomplete" | "exhaustive";
  contracts: number | null;
  processedBlock: string | null;
  receiptBlock: string | null;
  exhaustiveBlock: string | null;
  traceSupport: string | null;
};

export async function readContractCoverage(sql: Sql): Promise<ContractCoverageRead> {
  try {
    const cursor = await sql.query<{
      completeness: ContractCoverageRead["coverage"];
      tipBlock: string | null;
      lastReceiptBlock: string | null;
      exhaustiveBlock: string | null;
      traceSupport: string | null;
    }>(`SELECT completeness, "tipBlock"::text, "lastReceiptBlock"::text, "exhaustiveBlock"::text, "traceSupport"
        FROM "ContractDiscoveryCursor" WHERE "chainId" = 4663`);
    const count = await sql.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM "DiscoveredContract" WHERE "chainId" = 4663 AND "canonicalStatus" = 'canonical'`,
    );
    const row = cursor.rows[0];
    return {
      coverage: row?.completeness ?? "none",
      contracts: count.rows[0]?.count ?? 0,
      processedBlock: row?.tipBlock ?? null,
      receiptBlock: row?.lastReceiptBlock ?? null,
      exhaustiveBlock: row?.exhaustiveBlock ?? null,
      traceSupport: row?.traceSupport ?? null,
    };
  } catch (error) {
    const code = (error as { code?: string }).code;
    const missing = code === "42P01";
    return {
      coverage: missing ? "not_loaded" : "unavailable",
      contracts: null,
      processedBlock: null,
      receiptBlock: null,
      exhaustiveBlock: null,
      traceSupport: null,
    };
  }
}

export async function readLastSwapBlock(sql: Sql): Promise<string | null> {
  try {
    const rows = await sql.query<{ block: string | null }>(`SELECT max("blockNumber")::text AS block FROM "DiscoveredSwap"`);
    return rows.rows[0]?.block ?? null;
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "42P01") return null;
    return null;
  }
}

export async function readDiscoveredContract(sql: Sql, address: string) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return { coverage: "invalid" as const, contract: null };
  try {
    const found = await sql.query<{
      normalizedAddress: string;
      classification: string;
      detectionSource: string;
      verificationState: string;
      canonicalStatus: string;
      creationTxHash: string;
      creationBlock: string;
    }>(`SELECT "normalizedAddress", classification, "detectionSource", "verificationState", "canonicalStatus",
              "creationTxHash", "creationBlock"::text
       FROM "DiscoveredContract" WHERE "chainId" = 4663 AND "normalizedAddress" = $1`, [address.toLowerCase()]);
    const row = found.rows[0];
    if (!row || row.canonicalStatus !== "canonical") {
      return { coverage: "loaded" as const, contract: null, liquidityEvidence: "historical" as const, liveLiquidityVerified: false };
    }
    return {
      coverage: "loaded" as const,
      liquidityEvidence: "historical" as const,
      liveLiquidityVerified: false,
      contract: {
        address: row.normalizedAddress,
        classification: row.classification,
        provenance: row.detectionSource,
        verificationState: row.verificationState,
        creationTxHash: row.creationTxHash,
        creationBlock: row.creationBlock,
        tradable: false,
        legitimate: false,
      },
    };
  } catch (error) {
    const code = (error as { code?: string }).code;
    return { coverage: code === "42P01" ? "not_loaded" as const : "unavailable" as const, contract: null };
  }
}

export async function readIndexedMarket(sql: Sql, id: string) {
  try {
    const market = await sql.query<{ id: string; venueId: string; poolId: string }>(
      `SELECT id, "venueId", "poolId" FROM "DiscoveredMarket" WHERE id = $1`,
      [id],
    );
    const snapshot = await sql.query<{ liquidityUsd: string | null; source: string; blockNumber: string }>(
      `SELECT "liquidityUsd"::text, source, "blockNumber"::text FROM "LiquiditySnapshot" WHERE "marketId" = $1 ORDER BY "blockNumber" DESC LIMIT 1`,
      [id],
    );
    return {
      coverage: "loaded" as const,
      market: market.rows[0] ?? null,
      snapshot: snapshot.rows[0] ?? null,
      liquidityEvidence: "historical" as const,
      liveLiquidityVerified: false,
    };
  } catch (error) {
    const code = (error as { code?: string }).code;
    return {
      coverage: code === "42P01" ? "not_loaded" as const : "unavailable" as const,
      market: null,
      snapshot: null,
      liquidityEvidence: "historical" as const,
      liveLiquidityVerified: false,
    };
  }
}

export function discoveryFreshnessLabels() {
  const v3 = discoveryVenueRegistry().find((entry) => entry.venueId === "uniswap-v3");
  return {
    liquidityEvidence: "historical" as const,
    liveLiquidityVerified: false,
    v3LivePoller: v3 ? livePollerEnabled(v3) : false,
    tradingEnabled: false,
    headPublicationEnabled: DISCOVERY_HEAD_PUBLICATION_ENABLED,
    observedHead: null,
    safeHead: null,
    head: "unverified" as const,
  };
}
