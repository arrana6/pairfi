/**
 * One-shot idempotent indexer catch-up. Does not start/restart a daemon.
 * Replays TokenFactory / PairFiFactory logs from IndexerState.lastBlock+1 to head.
 */
import "dotenv/config";
import { prisma } from "@/lib/db";
import { BATCH_SIZE, CHAIN_ID, START_BLOCK, client, resolveAddresses, resolveOptionalV4LiquidityManager, resolveOptionalV4PoolManager } from "@/indexer/client";
import { loadContext } from "@/indexer/handlers";
import { catchUpIndexer } from "@/indexer/ingest";

async function main() {
  const addresses = resolveAddresses();
  const ctx = await loadContext({
    assetRegistry: addresses.assetRegistry,
    pairRegistry: addresses.pairRegistry,
    factory: addresses.factory,
    feeManager: addresses.feeManager,
    emergencyManager: addresses.emergencyManager,
    treasury: addresses.treasury,
    tokenFactory: addresses.tokenFactory,
    oracleAdapter: addresses.oracleAdapter,
    v4LiquidityManager: resolveOptionalV4LiquidityManager(),
    v4PoolManager: resolveOptionalV4PoolManager(),
  });
  const state = await prisma.indexerState.findUnique({ where: { id: 1 } });
  const latest = await client.getBlockNumber();
  let fromBlock = state && state.chainId === CHAIN_ID && state.factory.toLowerCase() === addresses.factory.toLowerCase()
    ? state.lastBlock + 1n
    : START_BLOCK;
  if (fromBlock < START_BLOCK) fromBlock = START_BLOCK;
  console.log(`catch-up chain=${CHAIN_ID} factory=${addresses.factory} from=${fromBlock} latest=${latest} batch=${BATCH_SIZE}`);
  if (fromBlock > latest) {
    console.log("already caught up");
    return;
  }
  const result = await catchUpIndexer(ctx, addresses.factory, latest, fromBlock);
  console.log(`catch-up done batches=${result.batches} logs=${result.logs} from=${result.fromBlock} to=${result.toBlock}`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
