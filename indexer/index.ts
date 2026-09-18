/**
 * PairFi event indexer.
 *
 *   Blockchain → getLogs (batched) → handlers → PostgreSQL → API → frontend
 *
 * The chain is the source of truth; this process only builds a read-optimized mirror. It is read-only
 * and holds no private keys. Restarting it resumes from IndexerState.lastBlock.
 */
import "dotenv/config";
import { prisma } from "@/lib/db";
import { BATCH_SIZE, CHAIN_ID, POLL_MS, RPC_URL, START_BLOCK, client, resolveAddresses, resolveOptionalV4LiquidityManager, resolveOptionalV4PoolManager } from "./client";
import { loadContext } from "./handlers";
import { autoTagNarratives, ensureNarratives, refreshOracles, refreshPairs } from "./tick";
import { bootstrapAdmins } from "./bootstrap";
import { ingestBlockRange } from "./ingest";

const TICK_EVERY_MS = 15_000;

async function main() {
  const addresses = resolveAddresses();
  console.log(`[indexer] chain ${CHAIN_ID}, factory ${addresses.factory}`);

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

  await resetIndexedDataIfDeploymentChanged(CHAIN_ID, addresses.factory);
  await ensureNarratives();
  await bootstrapAdmins();
  await seedProtocolState(addresses);

  const state = await prisma.indexerState.findUnique({ where: { id: 1 } });
  const sameDeployment =
    state && state.chainId === CHAIN_ID && state.factory.toLowerCase() === addresses.factory.toLowerCase();
  let fromBlock = sameDeployment ? state.lastBlock + 1n : START_BLOCK;
  if (fromBlock < START_BLOCK) fromBlock = START_BLOCK;
  console.log(`[indexer] startBlock ${START_BLOCK} rpc ${RPC_URL}`);

  let lastTick = 0;
  let caughtUp = false;

  for (;;) {
    try {
      const latest = await client.getBlockNumber();
      if (fromBlock <= latest) {
        const toBlock = fromBlock + BATCH_SIZE - 1n > latest ? latest : fromBlock + BATCH_SIZE - 1n;
        const result = await ingestBlockRange(ctx, fromBlock, toBlock, addresses.factory);
        if (result.logCount) console.log(`[indexer] ${fromBlock}-${toBlock}: ${result.logCount} logs`);
        fromBlock = toBlock + 1n;
        caughtUp = toBlock === latest;
      } else {
        caughtUp = true;
      }

      if (caughtUp && Date.now() - lastTick > TICK_EVERY_MS) {
        await refreshOracles(addresses.oracleAdapter);
        await refreshPairs();
        await autoTagNarratives();
        lastTick = Date.now();
      }
    } catch (err) {
      console.error(`[indexer] ${(err as Error).message.split("\n")[0]}`);
      await sleep(POLL_MS * 2);
      continue;
    }
    if (caughtUp) await sleep(POLL_MS);
  }
}

async function seedProtocolState(addresses: ReturnType<typeof resolveAddresses>) {
  const { FeeManagerAbi, EmergencyManagerAbi } = await import("@/lib/abis");
  const [creator, protocol, launchFee, launchesPaused, tradingPaused, registryPaused] = await Promise.all([
    client.readContract({ address: addresses.feeManager, abi: FeeManagerAbi, functionName: "creatorFeeBps" }),
    client.readContract({ address: addresses.feeManager, abi: FeeManagerAbi, functionName: "protocolFeeBps" }),
    client.readContract({ address: addresses.feeManager, abi: FeeManagerAbi, functionName: "launchFee" }),
    client.readContract({ address: addresses.emergencyManager, abi: EmergencyManagerAbi, functionName: "launchesPaused" }),
    client.readContract({ address: addresses.emergencyManager, abi: EmergencyManagerAbi, functionName: "tradingPaused" }),
    client.readContract({ address: addresses.emergencyManager, abi: EmergencyManagerAbi, functionName: "assetRegistryPaused" }),
  ]);
  let secondaryPairActivationFeeUsd = 0n;
  try {
    secondaryPairActivationFeeUsd = await client.readContract({
      address: addresses.feeManager,
      abi: FeeManagerAbi,
      functionName: "secondaryPairActivationFeeUsd",
    });
  } catch {
    // Pre-multi-pair FeeManager has no activation-fee getter.
  }
  await prisma.protocolState.upsert({
    where: { id: 1 },
    create: {
      id: 1,
      creatorFeeBps: Number(creator),
      protocolFeeBps: Number(protocol),
      launchFee: launchFee.toString(),
      secondaryPairActivationFeeUsd: secondaryPairActivationFeeUsd.toString(),
      launchesPaused,
      tradingPaused,
      assetRegistryPaused: registryPaused,
    },
    update: {
      creatorFeeBps: Number(creator),
      protocolFeeBps: Number(protocol),
      launchFee: launchFee.toString(),
      secondaryPairActivationFeeUsd: secondaryPairActivationFeeUsd.toString(),
      launchesPaused,
      tradingPaused,
      assetRegistryPaused: registryPaused,
    },
  });
}

/**
 * Pair / token / asset rows are not chain- or factory-scoped. Switching the indexer from Anvil
 * to Robinhood Testnet, or from a legacy 46630 factory to a public-ready redeploy, would mix
 * markets (including historical PFTL). Drop indexed protocol data when chain id or factory
 * changes; admin users and narrative definitions stay. This is not `prisma migrate reset`.
 */
async function resetIndexedDataIfDeploymentChanged(chainId: number, factory: string) {
  const state = await prisma.indexerState.findUnique({ where: { id: 1 } });
  if (!state) return;
  const factoryLc = factory.toLowerCase();
  const sameChain = state.chainId === chainId;
  const sameFactory = (state.factory || "").toLowerCase() === factoryLc;
  if (sameChain && sameFactory) return;
  console.warn(
    `[indexer] deployment changed (chain ${state.chainId}→${chainId}, factory ${state.factory || "(unset)"}→${factory}); clearing indexed protocol data`,
  );
  await prisma.$transaction([
    prisma.pairNarrative.deleteMany(),
    prisma.pairV4Graduation.deleteMany(),
    prisma.protocolFeeEvent.deleteMany(),
    prisma.trade.deleteMany(),
    prisma.holder.deleteMany(),
    prisma.position.deleteMany(),
    prisma.priceSnapshot.deleteMany(),
    prisma.riskAlert.deleteMany(),
    prisma.oracleSnapshot.deleteMany(),
    prisma.pair.deleteMany(),
    prisma.tokenMetadata.deleteMany(),
    prisma.token.deleteMany(),
    prisma.asset.deleteMany(),
    prisma.feeChange.deleteMany(),
    prisma.treasuryTransaction.deleteMany(),
    prisma.indexerState.deleteMany(),
  ]);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
