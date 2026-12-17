/**
 * Read-only verification of documented Robinhood 4663 venue addresses.
 * Never sends a transaction.
 */
import { createPublicClient, defineChain, getAddress, http } from "viem";
import { ROBINHOOD_V2_VENUE, ROBINHOOD_V4_VENUE, USDG_ADDRESS, WETH_ADDRESS } from "@/lib/discovery/constants";
import {
  POSITION_MANAGER_VIEW_ABI,
  QUOTER_VIEW_ABI,
  STATE_VIEW_ABI,
  UNIVERSAL_ROUTER_VIEW_ABI,
  V2_FACTORY_ABI,
  V2_PAIR_CREATED_EVENT,
  V4_INITIALIZE_EVENT,
  V4_SWAP_EVENT,
  decodeV4Initialize,
} from "@/lib/discovery/events";
import { robinhoodMainnetRpcUrl } from "@/lib/discovery/venues";

const chain = defineChain({
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [robinhoodMainnetRpcUrl()] } },
});

async function main() {
  if (process.env.DEXOMO_VENUE_RPC_EXECUTE !== "1") {
    throw new Error("Refusing venue RPC. Set DEXOMO_VENUE_RPC_EXECUTE=1 for one explicit read-only check.");
  }
  const client = createPublicClient({ chain, transport: http(robinhoodMainnetRpcUrl(), { timeout: 20_000 }) });
  const chainId = await client.getChainId();
  if (chainId !== 4663) throw new Error(`RPC chain ${chainId} is not 4663`);
  const latest = await client.getBlockNumber();
  const targets = {
    poolManager: ROBINHOOD_V4_VENUE.poolManager,
    stateView: ROBINHOOD_V4_VENUE.stateView,
    quoter: ROBINHOOD_V4_VENUE.quoter,
    positionManager: ROBINHOOD_V4_VENUE.positionManager,
    permit2: ROBINHOOD_V4_VENUE.permit2,
    universalRouter: ROBINHOOD_V4_VENUE.universalRouter,
    weth: WETH_ADDRESS,
    usdg: USDG_ADDRESS,
    v2Factory: ROBINHOOD_V2_VENUE.factory,
    reservesLens: ROBINHOOD_V4_VENUE.reservesLens,
  };
  const code: Record<string, number> = {};
  for (const [name, address] of Object.entries(targets)) {
    const bytecode = await client.getCode({ address: getAddress(address) });
    code[name] = bytecode && bytecode !== "0x" ? bytecode.length : 0;
    if (code[name] === 0 && name !== "reservesLens") throw new Error(`No bytecode at ${name} ${address}`);
  }
  const reads: Record<string, string> = {};
  async function readPm(label: string, fn: () => Promise<string>) {
    try {
      reads[label] = await fn();
    } catch (err) {
      reads[label] = `UNREADABLE:${(err as Error).message.slice(0, 80)}`;
    }
  }
  await readPm("stateView.poolManager", () =>
    client.readContract({ address: ROBINHOOD_V4_VENUE.stateView, abi: STATE_VIEW_ABI, functionName: "poolManager" }),
  );
  await readPm("quoter.poolManager", () =>
    client.readContract({ address: ROBINHOOD_V4_VENUE.quoter, abi: QUOTER_VIEW_ABI, functionName: "poolManager" }),
  );
  await readPm("universalRouter.poolManager", () =>
    client.readContract({ address: ROBINHOOD_V4_VENUE.universalRouter, abi: UNIVERSAL_ROUTER_VIEW_ABI, functionName: "poolManager" }),
  );
  await readPm("positionManager.poolManager", () =>
    client.readContract({ address: ROBINHOOD_V4_VENUE.positionManager, abi: POSITION_MANAGER_VIEW_ABI, functionName: "poolManager" }),
  );
  const v2Pairs = await client.readContract({ address: ROBINHOOD_V2_VENUE.factory, abi: V2_FACTORY_ABI, functionName: "allPairsLength" });
  const expectedPm = ROBINHOOD_V4_VENUE.poolManager.toLowerCase();
  for (const [label, value] of Object.entries(reads)) {
    if (value.startsWith("UNREADABLE")) continue;
    if (value.toLowerCase() !== expectedPm) throw new Error(`${label} mismatch ${value}`);
  }
  let recent: Record<string, unknown> = {};
  try {
    const from = latest > 400n ? latest - 400n : 0n;
    const [inits, swaps, pairs] = await Promise.all([
      client.getLogs({ address: ROBINHOOD_V4_VENUE.poolManager, event: V4_INITIALIZE_EVENT, fromBlock: from, toBlock: latest }),
      client.getLogs({ address: ROBINHOOD_V4_VENUE.poolManager, event: V4_SWAP_EVENT, fromBlock: from, toBlock: latest }),
      client.getLogs({ address: ROBINHOOD_V2_VENUE.factory, event: V2_PAIR_CREATED_EVENT, fromBlock: from, toBlock: latest }),
    ]);
    recent = {
      window: { from: from.toString(), to: latest.toString() },
      v4Initialize: inits.length,
      v4Swap: swaps.length,
      v2PairCreated: pairs.length,
      samplePool: inits[0] ? decodeV4Initialize(inits[0])?.poolId ?? null : null,
    };
  } catch (err) {
    recent = { error: (err as Error).message.slice(0, 200) };
  }
  console.log(
    JSON.stringify(
      {
        chainId,
        latestBlock: latest.toString(),
        poolManager: ROBINHOOD_V4_VENUE.poolManager,
        bytecode: code,
        poolManagerReads: reads,
        v2AllPairsLength: v2Pairs.toString(),
        recentLogs: recent,
        readOnly: true,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
