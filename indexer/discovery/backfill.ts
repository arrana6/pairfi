/**
 * Historical 4663 market backfill. Separate from the live `pnpm discovery:indexer` worker.
 * Writes the same discovery tables. Checkpoints use *-history venue ids so live progress is untouched.
 */
import "dotenv/config";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { MemoryDiscoveryStore } from "@/lib/discovery/engine";
import {
  historyCheckpoint,
  ingestHistoryRange,
  nextHistoryRange,
  type HistoryVenueId,
} from "@/lib/discovery/backfill";
import { createDiscoveryClient, createDiscoveryEngine, discoveryBatchSize, seedVenues } from "@/lib/discovery/live";
import { hydrateStore, persistCheckpoint, persistEngine } from "@/lib/discovery/persist";
import { rpcRuntimeStats, resetRpcRuntimeStats, withRpcRetry } from "@/lib/discovery/rpc";
import { provenVenueStartBlock, V2_FACTORY_START, V4_POOL_MANAGER_START } from "@/lib/discovery/start-blocks";
import { discoveryChainId, discoveryPollMs } from "@/lib/discovery/venues";

const VENUES: HistoryVenueId[] = ["uniswap-v4", "uniswap-v2"];

async function main() {
  const chainId = discoveryChainId();
  if (chainId !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`Discovery backfill only reads Robinhood mainnet ${ROBINHOOD_CHAIN_ID}. Refusing chain ${chainId}.`);
  }
  const client = createDiscoveryClient();
  const rpcChain = await withRpcRetry(() => client.getChainId());
  if (rpcChain !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`ROBINHOOD_MAINNET_RPC_URL returned chain ${rpcChain}, expected ${ROBINHOOD_CHAIN_ID}.`);
  }
  const store = new MemoryDiscoveryStore();
  seedVenues(store);
  await hydrateStore(store, chainId, { swaps: false });
  const engine = createDiscoveryEngine(store, client);
  const batch = discoveryBatchSize();
  const poll = discoveryPollMs();
  const once = process.env.DISCOVERY_BACKFILL_ONCE !== "0";
  resetRpcRuntimeStats();

  console.log(
    JSON.stringify({
      source: "discovery-backfill",
      chainId,
      batch: batch.toString(),
      v4Start: {
        block: V4_POOL_MANAGER_START.startBlock.toString(),
        tx: V4_POOL_MANAGER_START.txHash,
      },
      v2Start: {
        block: V2_FACTORY_START.startBlock.toString(),
        tx: V2_FACTORY_START.txHash,
      },
      readOnly: true,
    }),
  );

  for (;;) {
    let pending = false;
    try {
      for (const venueId of VENUES) {
        const range = await nextHistoryRange({ client, chainId, venueId, batch });
        if (!range || range.done) {
          console.log(
            `[backfill] ${venueId} caught up to live/lookback cap ${range?.cap.toString() ?? "?"} start=${provenVenueStartBlock(venueId)}`,
          );
          continue;
        }
        pending = true;
        const logs = await ingestHistoryRange(engine, client, venueId, range.from, range.to);
        const next = historyCheckpoint({
          chainId,
          venueId,
          startBlock: range.startBlock,
          toBlock: range.to,
        });
        store.upsertCheckpoint(next);
        await persistEngine(engine, { mergeCandles: true });
        await persistCheckpoint(next);
        store.clearVolatile();
        console.log(
          `[backfill] ${venueId} ${range.from}-${range.to}/${range.cap}: ${logs} logs markets=${engine.stats.marketsCreated} swaps=${engine.stats.swapsInserted} skipped=${engine.stats.skippedMalformedLogs} rpcRetries=${rpcRuntimeStats.retries}`,
        );
      }
      if (once && !pending) {
        console.log(
          `[backfill] complete markets=${store.listMarkets().length} created=${engine.stats.marketsCreated} swaps=${engine.stats.swapsInserted}`,
        );
        return;
      }
    } catch (err) {
      console.error(`[backfill] ${(err as Error).message.split("\n")[0]}`);
      if (once) throw err;
      await sleep(poll * 2);
      continue;
    }
    if (once && pending) continue;
    if (!pending) return;
    await sleep(poll);
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
