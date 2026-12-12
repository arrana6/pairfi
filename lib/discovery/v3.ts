import type { Address, Hex } from "viem";
import { ROBINHOOD_V3_FACTORY_DOCUMENTED } from "./constants";
import type { DiscoveryEngine } from "./engine";
import { decodeV3Burn, decodeV3Mint, decodeV3PoolCreated, decodeV3Swap } from "./events";

export type V3IndexedLog = {
  address: Address;
  data: Hex;
  topics: readonly Hex[];
  blockNumber: bigint;
  logIndex: number;
  transactionHash: Hex;
  timestamp: Date;
};

/**
 * Applies already-fetched V3 logs in canonical order. It does not read RPC.
 * PoolCreated is accepted only from the documented factory. Swap, Mint, and
 * Burn apply only to pools already created in this store.
 */
export async function applyV3Logs(
  engine: DiscoveryEngine,
  chainId: number,
  logs: readonly V3IndexedLog[],
): Promise<{ applied: number; duplicates: number }> {
  const ordered = [...logs].sort((a, b) =>
    a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1,
  );
  const seen = new Set<string>();
  let applied = 0;
  let duplicates = 0;
  const before = engine.stats.swapsDuplicate;
  for (const log of ordered) {
    const id = `${log.transactionHash.toLowerCase()}:${log.logIndex}`;
    if (seen.has(id)) {
      duplicates += 1;
      continue;
    }
    seen.add(id);
    const ctx = {
      timestamp: log.timestamp,
      txHash: log.transactionHash,
      logIndex: log.logIndex,
      blockNumber: log.blockNumber,
    };
    const created = decodeV3PoolCreated(log);
    if (created && log.address.toLowerCase() === ROBINHOOD_V3_FACTORY_DOCUMENTED.toLowerCase()) {
      await engine.ingestV3PoolCreated(chainId, created, ctx);
      applied += 1;
      continue;
    }
    const swap = decodeV3Swap(log);
    if (swap) {
      const row = engine.ingestV3Swap(chainId, log.address, swap, ctx);
      if (row) applied += 1;
      continue;
    }
    const mint = decodeV3Mint(log);
    if (mint) {
      engine.ingestV3Liquidity(chainId, log.address, "mint", mint, ctx);
      applied += 1;
      continue;
    }
    const burn = decodeV3Burn(log);
    if (burn) {
      engine.ingestV3Liquidity(chainId, log.address, "burn", burn, ctx);
      applied += 1;
    }
  }
  return { applied, duplicates: duplicates + (engine.stats.swapsDuplicate - before) };
}
