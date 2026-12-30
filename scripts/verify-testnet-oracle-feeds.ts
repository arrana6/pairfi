/**
 * Bounded read-only verification of committed 46630 oracle feeds.
 *
 * Session authorization may allow this CLI to call the official testnet RPC.
 * In-app gates stay closed: TESTNET_RPC_APPROVED remains false.
 * Mock feed answers are recorded as mock observations only. They do not
 * produce liquidityUsd, eligibility, or a production threshold.
 */
import { createPublicClient, getAddress, http } from "viem";
import { AssetRegistryAbi, MockAggregatorV3Abi, OracleAdapterAbi } from "../lib/abis";
import { TESTNET_V3_VENUE } from "../lib/trading/chains";
import { TESTNET_RPC_URL } from "../lib/verification/constants";
import { LIVE_TRADING_ENABLED } from "../lib/trading/safety/live-gate";
import { AUTOPILOT_ENABLED } from "../lib/trading/safety/autopilot";
import {
  MAINNET_EXECUTION_ENABLED,
  TESTNET_EXECUTION_ENABLED,
  TESTNET_RPC_APPROVED,
  WALLET_SIGNING_APPROVED,
} from "../lib/trading/execution/gates";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import {
  TESTNET_ASSET_REGISTRY,
  TESTNET_ORACLE_ADAPTER,
  TESTNET_PAIRFI_QUOTE_FEEDS,
  committedTestnetOraclesAreMocks,
  identifiedV3TokensMatchPairFiQuoteAssets,
  mockOracleGrantsIndependentUsdLiquidity,
  mockOraclePriceToLiquidityUsd,
} from "../lib/trading/safety/oracles";

const MAX_CALLS = 40;
const OFFICIAL_TESTNET_RPC = "https://rpc.testnet.chain.robinhood.com";
let calls = 0;

function bump(label: string) {
  calls += 1;
  if (calls > MAX_CALLS) throw new Error(`RPC budget exceeded at ${label}`);
}

function refuseRpc(url: string) {
  const lower = url.toLowerCase();
  if (lower.includes("rpc.mainnet.chain.robinhood.com") || lower.includes("mainnet")) {
    throw new Error("Mainnet RPC is forbidden.");
  }
  if (url !== OFFICIAL_TESTNET_RPC) {
    throw new Error("Only the official Robinhood testnet RPC is allowed.");
  }
}

refuseRpc(TESTNET_RPC_URL);
if (
  LIVE_TRADING_ENABLED !== false ||
  AUTOPILOT_ENABLED !== false ||
  TESTNET_EXECUTION_ENABLED !== false ||
  MAINNET_EXECUTION_ENABLED !== false ||
  TESTNET_RPC_APPROVED !== false ||
  WALLET_SIGNING_APPROVED !== false ||
  LIVE_PRODUCTION_ACTIVATION_APPROVED !== false
) {
  throw new Error("Refusing oracle verification while a live gate is open.");
}
if (!committedTestnetOraclesAreMocks()) {
  throw new Error("Committed 46630 oracle artifacts must remain labeled TEST_MOCK.");
}
if (identifiedV3TokensMatchPairFiQuoteAssets()) {
  throw new Error("Identified V3 tokens must remain distinct from PairFi quote assets.");
}

const client = createPublicClient({
  transport: http(OFFICIAL_TESTNET_RPC, { timeout: 20_000, retryCount: 1 }),
});

async function bytecode(address: `0x${string}`) {
  bump(`code:${address}`);
  const code = await client.getBytecode({ address });
  return Boolean(code && code !== "0x");
}

async function readFeed(address: `0x${string}`) {
  bump(`feed.decimals:${address}`);
  const decimals = await client.readContract({ address, abi: MockAggregatorV3Abi, functionName: "decimals" });
  bump(`feed.description:${address}`);
  const description = await client.readContract({ address, abi: MockAggregatorV3Abi, functionName: "description" });
  bump(`feed.round:${address}`);
  const round = await client.readContract({ address, abi: MockAggregatorV3Abi, functionName: "latestRoundData" });
  if (!description.toUpperCase().includes("TEST MOCK")) {
    throw new Error(`Feed ${address} is not labeled TEST MOCK: ${description}`);
  }
  return {
    address,
    decimals,
    description,
    answer: round[1].toString(),
    updatedAt: round[3].toString(),
    liquidityUsd: mockOraclePriceToLiquidityUsd(round[1].toString()),
  };
}

async function readRegistry(token: `0x${string}`) {
  bump(`registry:${token}`);
  const asset = await client.readContract({
    address: TESTNET_ASSET_REGISTRY,
    abi: AssetRegistryAbi,
    functionName: "getAsset",
    args: [token],
  });
  return {
    token: getAddress(asset.token),
    symbol: asset.symbol,
    status: Number(asset.status),
    oracle: getAddress(asset.oracle),
  };
}

async function readAdapter(token: `0x${string}`) {
  bump(`adapter.price:${token}`);
  try {
    const [price, updatedAt, status] = await client.readContract({
      address: TESTNET_ORACLE_ADAPTER,
      abi: OracleAdapterAbi,
      functionName: "getPriceUsd",
      args: [token],
    });
    return { priced: true as const, price: price.toString(), updatedAt: updatedAt.toString(), status: Number(status) };
  } catch {
    return { priced: false as const, error: "reverted" };
  }
}

async function main() {
  bump("chainId");
  const chainId = await client.getChainId();
  if (chainId !== 46630) throw new Error(`expected chain 46630, got ${chainId}`);
  bump("blockNumber");
  const blockNumber = await client.getBlockNumber();

  const present = {
    oracleAdapter: await bytecode(TESTNET_ORACLE_ADAPTER),
    assetRegistry: await bytecode(TESTNET_ASSET_REGISTRY),
    pairfiWeth: await bytecode(TESTNET_PAIRFI_QUOTE_FEEDS.weth.token),
    pairfiUsdg: await bytecode(TESTNET_PAIRFI_QUOTE_FEEDS.usdg.token),
    wethFeed: await bytecode(TESTNET_PAIRFI_QUOTE_FEEDS.weth.feed),
    usdgFeed: await bytecode(TESTNET_PAIRFI_QUOTE_FEEDS.usdg.feed),
    v3Weth: await bytecode(TESTNET_V3_VENUE.weth),
    tUsdg: await bytecode(TESTNET_V3_VENUE.token),
  };
  if (Object.values(present).some((value) => value !== true)) {
    throw new Error("A committed oracle, feed, or token address has no bytecode.");
  }

  const pairfiWeth = await readRegistry(TESTNET_PAIRFI_QUOTE_FEEDS.weth.token);
  const pairfiUsdg = await readRegistry(TESTNET_PAIRFI_QUOTE_FEEDS.usdg.token);
  const v3Weth = await readRegistry(TESTNET_V3_VENUE.weth);
  const tUsdg = await readRegistry(TESTNET_V3_VENUE.token);
  if (pairfiWeth.oracle !== TESTNET_PAIRFI_QUOTE_FEEDS.weth.feed) throw new Error("PairFi WETH registry oracle mismatch");
  if (pairfiUsdg.oracle !== TESTNET_PAIRFI_QUOTE_FEEDS.usdg.feed) throw new Error("PairFi USDG registry oracle mismatch");
  if (v3Weth.oracle !== "0x0000000000000000000000000000000000000000") {
    throw new Error("V3 WETH unexpectedly has a PairFi registry oracle");
  }
  if (tUsdg.oracle !== "0x0000000000000000000000000000000000000000") {
    throw new Error("tUSDG unexpectedly has a PairFi registry oracle");
  }

  const adapterV3Weth = await readAdapter(TESTNET_V3_VENUE.weth);
  const adapterTusdg = await readAdapter(TESTNET_V3_VENUE.token);
  if (adapterV3Weth.priced || adapterTusdg.priced) {
    throw new Error("OracleAdapter unexpectedly priced an identified V3 token.");
  }

  const report = {
    rpc: OFFICIAL_TESTNET_RPC,
    chainId,
    blockNumber: blockNumber.toString(),
    oracleKind: "TEST_MOCK_AGGREGATOR",
    feeds: {
      weth: await readFeed(TESTNET_PAIRFI_QUOTE_FEEDS.weth.feed),
      usdg: await readFeed(TESTNET_PAIRFI_QUOTE_FEEDS.usdg.feed),
    },
    registry: { pairfiWeth, pairfiUsdg, v3Weth, tUsdg },
    adapter: {
      pairfiWeth: await readAdapter(TESTNET_PAIRFI_QUOTE_FEEDS.weth.token),
      pairfiUsdg: await readAdapter(TESTNET_PAIRFI_QUOTE_FEEDS.usdg.token),
      v3Weth: adapterV3Weth,
      tUsdg: adapterTusdg,
    },
    coversIdentifiedV3Market: false,
    independentUsdSource: mockOracleGrantsIndependentUsdLiquidity(),
    liquidityUsd: null,
    eligibility: "not granted",
    rpcCalls: calls,
  };
  console.log(JSON.stringify(report, (_, value) => (typeof value === "bigint" ? value.toString() : value), 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
