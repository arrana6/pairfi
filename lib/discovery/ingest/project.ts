/**
 * Decode normalized logs with the existing V2/V3/V4 projectors' decoders.
 * Adapters do not decode Uniswap events. This module is the shared handoff.
 */
import {
  decodeV2Burn,
  decodeV2Mint,
  decodeV2PairCreated,
  decodeV2Swap,
  decodeV2Sync,
  decodeV3Burn,
  decodeV3Mint,
  decodeV3PoolCreated,
  decodeV3Swap,
  decodeV4Initialize,
  decodeV4ModifyLiquidity,
  decodeV4Swap,
} from "../events";
import type { NormalizedBlockRecord, NormalizedLog } from "./types";

export type ProjectedDiscoveryLog = {
  blockNumber: bigint;
  blockHash: string;
  transactionHash: string;
  logIndex: number;
  v2PairCreated: ReturnType<typeof decodeV2PairCreated>;
  v2Swap: ReturnType<typeof decodeV2Swap>;
  v2Sync: ReturnType<typeof decodeV2Sync>;
  v2Mint: ReturnType<typeof decodeV2Mint>;
  v2Burn: ReturnType<typeof decodeV2Burn>;
  v3PoolCreated: ReturnType<typeof decodeV3PoolCreated>;
  v3Swap: ReturnType<typeof decodeV3Swap>;
  v3Mint: ReturnType<typeof decodeV3Mint>;
  v3Burn: ReturnType<typeof decodeV3Burn>;
  v4Initialize: ReturnType<typeof decodeV4Initialize>;
  v4Swap: ReturnType<typeof decodeV4Swap>;
  v4ModifyLiquidity: ReturnType<typeof decodeV4ModifyLiquidity>;
};

function asDecoderLog(log: NormalizedLog) {
  return {
    address: log.address as `0x${string}`,
    data: log.data as `0x${string}`,
    topics: log.topics as `0x${string}`[],
  };
}

export function projectNormalizedLog(log: NormalizedLog): ProjectedDiscoveryLog {
  const decoded = asDecoderLog(log);
  return {
    blockNumber: log.blockNumber,
    blockHash: log.blockHash,
    transactionHash: log.transactionHash,
    logIndex: log.logIndex,
    v2PairCreated: decodeV2PairCreated(decoded),
    v2Swap: decodeV2Swap(decoded),
    v2Sync: decodeV2Sync(decoded),
    v2Mint: decodeV2Mint(decoded),
    v2Burn: decodeV2Burn(decoded),
    v3PoolCreated: decodeV3PoolCreated(decoded),
    v3Swap: decodeV3Swap(decoded),
    v3Mint: decodeV3Mint(decoded),
    v3Burn: decodeV3Burn(decoded),
    v4Initialize: decodeV4Initialize(decoded),
    v4Swap: decodeV4Swap(decoded),
    v4ModifyLiquidity: decodeV4ModifyLiquidity(decoded),
  };
}

export function projectNormalizedRecords(records: readonly NormalizedBlockRecord[]): ProjectedDiscoveryLog[] {
  return records.flatMap((record) => record.logs.map(projectNormalizedLog));
}

export function projectorFingerprint(records: readonly NormalizedBlockRecord[]): string {
  return JSON.stringify(
    projectNormalizedRecords(records).map((row) => ({
      blockNumber: row.blockNumber.toString(),
      blockHash: row.blockHash,
      transactionHash: row.transactionHash,
      logIndex: row.logIndex,
      v2PairCreated: row.v2PairCreated,
      v2Swap: row.v2Swap,
      v2Sync: row.v2Sync,
      v2Mint: row.v2Mint,
      v2Burn: row.v2Burn,
      v3PoolCreated: row.v3PoolCreated,
      v3Swap: row.v3Swap,
      v3Mint: row.v3Mint,
      v3Burn: row.v3Burn,
      v4Initialize: row.v4Initialize,
      v4Swap: row.v4Swap,
      v4ModifyLiquidity: row.v4ModifyLiquidity,
    })),
    (_key, value) => (typeof value === "bigint" ? value.toString() : value),
  );
}
