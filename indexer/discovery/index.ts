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
  ingestV2Range,
  ingestV4Range,
  liveCatchUpBatch,
  liveIndexerHealth,
  nextCheckpoint,
  resolveStartBlock,
  seedVenues,
} from "@/lib/discovery/live";
import { hydrateStore, loadCheckpoint, persistCheckpoint, persistEngine } from "@/lib/discovery/persist";
import { formatRpcError, rpcRuntimeStats, resetRpcRuntimeStats, withRpcRetry } from "@/lib/discovery/rpc";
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
  await hydrateStore(store, chainId);
  seedVenues(store);
  const engine = createDiscoveryEngine(store, client);
  const poll = discoveryPollMs();
  resetRpcRuntimeStats();

  console.log(`[discovery] read-only chain ${chainId} live-tail`);
  const railway = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID);
  const once = !railway && (process.env.DISCOVERY_ONCE === "1" || process.env.DISCOVERY_ONCE === "true");
  const progressAt: Record<"uniswap-v4" | "uniswap-v2", number> = {
    "uniswap-v4": 0,
    "uniswap-v2": 0,
  };
  let consecutiveFailures = 0;

  for (;;) {
    let behindHead = 0n;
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
        const behind = latest > from ? latest - from : 0n;
        if (behind > behindHead) behindHead = behind;
        const health = liveIndexerHealth({
          head: latest,
          lastBlock: cp?.lastBlock ?? 0n,
          updatedAtMs: progressAt[venueId],
          nowMs: Date.now(),
        });
        if (health.stalled) {
          console.warn(
            `[discovery] stalled venue=${venueId} head=${latest} checkpoint=${cp?.lastBlock ?? "none"} behind=${health.behind} ageMs=${health.ageMs} — process running is not indexer healthy`,
          );
        }
        const batch = liveCatchUpBatch(behind, consecutiveFailures);
        const to = from + batch - 1n > latest ? latest : from + batch - 1n;
        const logs =
          venueId === "uniswap-v4"
            ? await ingestV4Range(engine, client, from, to)
            : await ingestV2Range(engine, client, from, to);
        const next = nextCheckpoint({ chainId, venueId, startBlock: cp?.startBlock ?? from, toBlock: to });
        try {
          await persistEngine(engine);
          store.upsertCheckpoint(next);
          await persistCheckpoint(next);
        } catch (err) {
          if (cp) store.upsertCheckpoint(cp);
          throw err;
        }
        store.clearVolatile();
        progressAt[venueId] = Date.now();
        consecutiveFailures = 0;
        if (logs || once || behind > 10_000n || health.stalled) {
          console.log(
            `[discovery] ${venueId} ${from}-${to}/${latest}: ${logs} logs behind=${behind} batch=${batch} ageMs=${health.ageMs} markets=${engine.stats.marketsCreated} swaps=${engine.stats.swapsInserted} skipped=${engine.stats.skippedMalformedLogs} rpcRetries=${rpcRuntimeStats.retries} rpcFailures=${rpcRuntimeStats.failures}`,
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
      consecutiveFailures += 1;
      console.error(`[discovery] ${formatRpcError(err)} failures=${consecutiveFailures}`);
      if (once) throw err;
      await sleep(Math.min(poll * 2 ** consecutiveFailures, 30_000));
      continue;
    }
    if (once) continue;
    if (behindHead > 2_000n) continue;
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
