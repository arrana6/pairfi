/**
 * Durable Uniswap V2 Mint/Burn and V4 ModifyLiquidity history.
 * Rows are not reserves, not USD liquidity, and not LiquiditySnapshot.
 * The tables are created only by the unapplied liquidity migration.
 */
import type { Prisma } from "@/lib/generated/prisma/client";
import { canonicalHash } from "@/lib/indexer/canonical";
import { assertDiscoveryFencePresent } from "./writer-fence";
import type { HistoricalV2LiquidityDraft } from "./v2";

export const HISTORICAL_V4_VENUE_ID = "uniswap-v4";

export type HistoricalV4LiquidityDraft = {
  chainId: number;
  poolId: string;
  blockNumber: bigint;
  blockHash: string;
  txHash: string;
  logIndex: number;
  timestamp: Date;
  sender: string;
  tickLower: number;
  tickUpper: number;
  liquidityDelta: string;
  salt: string;
};

type Sql = Prisma.TransactionClient;

export function historicalLiquidityEventId(event: { chainId: number; txHash: string; logIndex: number }): string {
  return `${event.chainId}:${event.txHash.toLowerCase()}:${event.logIndex}`;
}

async function tablePresent(tx: Sql, name: "HistoricalV2LiquidityEvent" | "HistoricalV4LiquidityEvent"): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ rel: string | null }>>`
    SELECT to_regclass(${`public."${name}"`})::text AS rel`;
  return Boolean(rows[0]?.rel);
}

export async function persistHistoricalV2LiquidityEvents(
  tx: Sql,
  events: readonly HistoricalV2LiquidityDraft[],
): Promise<number> {
  if (events.length === 0) return 0;
  assertDiscoveryFencePresent();
  if (!(await tablePresent(tx, "HistoricalV2LiquidityEvent"))) {
    throw new Error("HistoricalV2LiquidityEvent is absent. The liquidity migration is not applied.");
  }
  let written = 0;
  for (const event of events) {
    if (event.chainId !== 4663) throw new Error("Historical V2 liquidity events are limited to chain 4663.");
    const id = historicalLiquidityEventId(event);
    const pool = event.poolAddress.toLowerCase();
    const blockHash = event.blockHash.toLowerCase();
    const txHash = event.txHash.toLowerCase();
    const existing = await tx.$queryRaw<Array<{ blockHash: string; kind: string; poolAddress: string }>>`
      SELECT "blockHash", kind, "poolAddress" FROM "HistoricalV2LiquidityEvent"
      WHERE "chainId" = ${event.chainId} AND "txHash" = ${txHash} AND "logIndex" = ${event.logIndex}
      FOR UPDATE`;
    const prior = existing[0];
    if (prior) {
      if (prior.blockHash.toLowerCase() !== blockHash || prior.kind !== event.kind || prior.poolAddress !== pool) {
        throw new Error(`Historical V2 liquidity event ${id} conflicts with the stored row. The checkpoint was not moved.`);
      }
      continue;
    }
    await tx.$executeRaw`
      INSERT INTO "HistoricalV2LiquidityEvent" (
        id, "chainId", "venueId", "poolAddress", kind, "blockNumber", "blockHash", "txHash", "logIndex", timestamp,
        sender, recipient, amount0, amount1
      ) VALUES (
        ${id}, ${event.chainId}, ${"uniswap-v2"}, ${pool}, ${event.kind}, ${event.blockNumber}, ${blockHash},
        ${txHash}, ${event.logIndex}, ${event.timestamp}, ${event.sender.toLowerCase()},
        ${event.recipient ? event.recipient.toLowerCase() : null}, ${event.amount0}, ${event.amount1}
      )`;
    written += 1;
  }
  return written;
}

export async function persistHistoricalV4LiquidityEvents(
  tx: Sql,
  events: readonly HistoricalV4LiquidityDraft[],
): Promise<number> {
  if (events.length === 0) return 0;
  assertDiscoveryFencePresent();
  if (!(await tablePresent(tx, "HistoricalV4LiquidityEvent"))) {
    throw new Error("HistoricalV4LiquidityEvent is absent. The liquidity migration is not applied.");
  }
  let written = 0;
  for (const event of events) {
    if (event.chainId !== 4663) throw new Error("Historical V4 liquidity events are limited to chain 4663.");
    if (event.tickLower >= event.tickUpper) throw new Error("V4 ModifyLiquidity requires tickLower < tickUpper.");
    const id = historicalLiquidityEventId(event);
    const poolId = event.poolId.toLowerCase();
    const blockHash = event.blockHash.toLowerCase();
    const txHash = event.txHash.toLowerCase();
    const existing = await tx.$queryRaw<Array<{ blockHash: string; poolId: string }>>`
      SELECT "blockHash", "poolId" FROM "HistoricalV4LiquidityEvent"
      WHERE "chainId" = ${event.chainId} AND "txHash" = ${txHash} AND "logIndex" = ${event.logIndex}
      FOR UPDATE`;
    const prior = existing[0];
    if (prior) {
      if (prior.blockHash.toLowerCase() !== blockHash || prior.poolId !== poolId) {
        throw new Error(`Historical V4 liquidity event ${id} conflicts with the stored row. The checkpoint was not moved.`);
      }
      continue;
    }
    await tx.$executeRaw`
      INSERT INTO "HistoricalV4LiquidityEvent" (
        id, "chainId", "venueId", "poolId", "blockNumber", "blockHash", "txHash", "logIndex", timestamp,
        sender, "tickLower", "tickUpper", "liquidityDelta", salt
      ) VALUES (
        ${id}, ${event.chainId}, ${HISTORICAL_V4_VENUE_ID}, ${poolId}, ${event.blockNumber}, ${blockHash},
        ${txHash}, ${event.logIndex}, ${event.timestamp}, ${event.sender.toLowerCase()},
        ${event.tickLower}, ${event.tickUpper}, ${event.liquidityDelta}, ${event.salt.toLowerCase()}
      )`;
    written += 1;
  }
  return written;
}

export async function invalidateHistoricalLiquidityFork(
  tx: Sql,
  input: { chainId: number; ancestorNumber: bigint; ancestorHash: string },
): Promise<{ v2: number; v4: number }> {
  assertDiscoveryFencePresent();
  if (!canonicalHash(input.ancestorHash)) throw new Error("Liquidity rewind requires the ancestor block hash.");
  const ancestorHash = input.ancestorHash.toLowerCase();
  let v2 = 0;
  let v4 = 0;
  if (await tablePresent(tx, "HistoricalV2LiquidityEvent")) {
    v2 = Number(await tx.$executeRaw`
      DELETE FROM "HistoricalV2LiquidityEvent"
      WHERE "chainId" = ${input.chainId}
        AND (
          "blockNumber" > ${input.ancestorNumber}
          OR ("blockNumber" = ${input.ancestorNumber} AND "blockHash" <> ${ancestorHash})
        )`);
  }
  if (await tablePresent(tx, "HistoricalV4LiquidityEvent")) {
    v4 = Number(await tx.$executeRaw`
      DELETE FROM "HistoricalV4LiquidityEvent"
      WHERE "chainId" = ${input.chainId}
        AND (
          "blockNumber" > ${input.ancestorNumber}
          OR ("blockNumber" = ${input.ancestorNumber} AND "blockHash" <> ${ancestorHash})
        )`);
  }
  return { v2, v4 };
}
