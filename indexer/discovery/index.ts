/**
 * Read-only Robinhood 4663 market discovery indexer.
 * Never sends transactions. Separate from the 46630 PairFi protocol indexer.
 */
import "dotenv/config";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { MemoryDiscoveryStore } from "@/lib/discovery/engine";
import {
  createDiscoveryClient,
  createDiscoveryEngine,
  discoveryBatchSize,
  ingestV2Range,
  ingestV4Range,
  nextCheckpoint,
  resolveStartBlock,
  seedVenues,
} from "@/lib/discovery/live";
import { hydrateStore, loadCheckpoint, persistCheckpoint, persistEngine } from "@/lib/discovery/persist";
import { rpcRuntimeStats, resetRpcRuntimeStats, withRpcRetry } from "@/lib/discovery/rpc";
import { discoveryChainId, discoveryEndBlock, discoveryPollMs } from "@/lib/discovery/venues";
import { checkpointId } from "@/lib/discovery/identity";

async function main() {
  const chainId = discoveryChainId();
  if (chainId !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`Discovery indexer only reads Robinhood mainnet ${ROBINHOOD_CHAIN_ID}. Refusing chain ${chainId}.`);
  }
  const client = createDiscoveryClient();
  const rpcChain = await withRpcRetry(() => client.getChainId());
  if (rpcChain !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`ROBINHOOD_MAINNET_RPC_URL returned chain ${rpcChain}, expected ${ROBINHOOD_CHAIN_ID}.`);
  }
  const store = new MemoryDiscoveryStore();
  seedVenues(store);
  await hydrateStore(store, chainId);
  const engine = createDiscoveryEngine(store, client);
  const batch = discoveryBatchSize();
  const poll = discoveryPollMs();
  resetRpcRuntimeStats();

  console.log(`[discovery] read-only chain ${chainId} batch ${batch}`);
  const once = process.env.DISCOVERY_ONCE === "1" || process.env.DISCOVERY_ONCE === "true";

  for (;;) {
    try {
      const head = await withRpcRetry(() => client.getBlockNumber());
      const cap = discoveryEndBlock();
      const latest = cap != null && cap < head ? cap : head;
      let pending = false;
      for (const venueId of ["uniswap-v4", "uniswap-v2"] as const) {
        const cp = store.getCheckpoint(checkpointId(chainId, venueId)) ?? (await loadCheckpoint(chainId, venueId));
        if (once && cp && cp.lastBlock >= latest) continue;
        const from = await resolveStartBlock(client, cp);
        if (from > latest) continue;
        pending = true;
        const to = from + batch - 1n > latest ? latest : from + batch - 1n;
        const logs =
          venueId === "uniswap-v4"
            ? await ingestV4Range(engine, client, from, to)
            : await ingestV2Range(engine, client, from, to);
        const next = nextCheckpoint({ chainId, venueId, startBlock: cp?.startBlock ?? from, toBlock: to });
        store.upsertCheckpoint(next);
        await persistEngine(engine);
        await persistCheckpoint(next);
        if (logs || once) {
          console.log(
            `[discovery] ${venueId} ${from}-${to}: ${logs} logs markets=${engine.stats.marketsCreated} swaps=${engine.stats.swapsInserted} skipped=${engine.stats.skippedMalformedLogs} rpcRetries=${rpcRuntimeStats.retries} rpcFailures=${rpcRuntimeStats.failures}`,
          );
        }
      }
      if (once && !pending) {
        console.log(
          `[discovery] catch-up complete markets=${store.listMarkets().length} swaps=${engine.stats.swapsInserted} skipped=${engine.stats.skippedMalformedLogs} rpcRetries=${rpcRuntimeStats.retries} rpcFailures=${rpcRuntimeStats.failures}`,
        );
        return;
      }
    } catch (err) {
      console.error(`[discovery] ${(err as Error).message.split("\n")[0]}`);
      if (once) throw err;
      await sleep(poll * 2);
      continue;
    }
    if (once) continue;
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
