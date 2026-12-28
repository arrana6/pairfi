import {
  decodeEventLog,
  isAddress,
  parseAbiItem,
  toEventSelector,
  type Address,
  type Hex,
} from "viem";
import type {
  V2BurnDecoded,
  V2MintDecoded,
  V2PairCreatedDecoded,
  V2SwapDecoded,
  V2SyncDecoded,
  V3LiquidityDecoded,
  V3PoolCreatedDecoded,
  V3SwapDecoded,
  V4InitializeEvent,
  V4ModifyLiquidityDecoded,
  V4SwapDecoded,
} from "./types";

export const V4_INITIALIZE_EVENT = parseAbiItem(
  "event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)",
);

export const V4_SWAP_EVENT = parseAbiItem(
  "event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)",
);

export const V4_MODIFY_LIQUIDITY_EVENT = parseAbiItem(
  "event ModifyLiquidity(bytes32 indexed id, address indexed sender, int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt)",
);

export const V2_PAIR_CREATED_EVENT = parseAbiItem(
  "event PairCreated(address indexed token0, address indexed token1, address pair, uint256 allPairsLength)",
);

/**
 * Uniswap V2 Factory.sol uses an unnamed last argument (`uint`).
 * viem then returns `args` as a tuple, so `args.token0` is undefined even on valid logs.
 */
export const V2_PAIR_CREATED_EVENT_UNNAMED = parseAbiItem(
  "event PairCreated(address indexed token0, address indexed token1, address pair, uint256)",
);

export const V2_PAIR_CREATED_TOPIC = toEventSelector(V2_PAIR_CREATED_EVENT);

export const V2_SWAP_EVENT = parseAbiItem(
  "event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)",
);

export const V2_SYNC_EVENT = parseAbiItem(
  "event Sync(uint112 reserve0, uint112 reserve1)",
);

/** Official Uniswap V2 pair Mint. Amounts are token deposits, not reserves. */
export const V2_MINT_EVENT = parseAbiItem(
  "event Mint(address indexed sender, uint256 amount0, uint256 amount1)",
);

/** Official Uniswap V2 pair Burn. Amounts are token withdrawals, not reserves. */
export const V2_BURN_EVENT = parseAbiItem(
  "event Burn(address indexed sender, uint256 amount0, uint256 amount1, address indexed to)",
);

export const V3_POOL_CREATED_EVENT = parseAbiItem(
  "event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)",
);

export const V3_SWAP_EVENT = parseAbiItem(
  "event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)",
);

export const V3_MINT_EVENT = parseAbiItem(
  "event Mint(address sender, address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)",
);

export const V3_BURN_EVENT = parseAbiItem(
  "event Burn(address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)",
);

export const STATE_VIEW_ABI = [
  {
    type: "function",
    name: "poolManager",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "address" }],
  },
  {
    type: "function",
    name: "getSlot0",
    stateMutability: "view",
    inputs: [{ name: "poolId", type: "bytes32" }],
    outputs: [
      { name: "sqrtPriceX96", type: "uint160" },
      { name: "tick", type: "int24" },
      { name: "protocolFee", type: "uint24" },
      { name: "lpFee", type: "uint24" },
    ],
  },
  {
    type: "function",
    name: "getLiquidity",
    stateMutability: "view",
    inputs: [{ name: "poolId", type: "bytes32" }],
    outputs: [{ type: "uint128" }],
  },
] as const;

export const V2_FACTORY_ABI = [
  {
    type: "function",
    name: "allPairsLength",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
] as const;

export const V2_PAIR_ABI = [
  {
    type: "function",
    name: "getReserves",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "reserve0", type: "uint112" },
      { name: "reserve1", type: "uint112" },
      { name: "blockTimestampLast", type: "uint32" },
    ],
  },
] as const;

export const POOL_MANAGER_VIEW_ABI = [
  { type: "function", name: "protocolFeeController", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

export const UNIVERSAL_ROUTER_VIEW_ABI = [
  { type: "function", name: "poolManager", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

export const QUOTER_VIEW_ABI = [
  { type: "function", name: "poolManager", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

export const POSITION_MANAGER_VIEW_ABI = [
  { type: "function", name: "poolManager", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

export const ERC20_STRING_ABI = [
  { type: "function", name: "name", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "totalSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
] as const;

export const ERC20_BYTES32_ABI = [
  { type: "function", name: "name", stateMutability: "view", inputs: [], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "bytes32" }] },
] as const;

function decode<T>(abi: readonly unknown[], log: { data: Hex; topics: readonly Hex[] }, eventName: string): T | null {
  try {
    const decoded = decodeEventLog({
      abi: abi as never,
      data: log.data,
      topics: log.topics as [Hex, ...Hex[]],
    });
    if (decoded.eventName !== eventName) return null;
    return decoded.args as T;
  } catch {
    return null;
  }
}

export function decodeV4Initialize(log: { data: Hex; topics: readonly Hex[] }): V4InitializeEvent | null {
  const args = decode<{
    id: Hex;
    currency0: V4InitializeEvent["currency0"];
    currency1: V4InitializeEvent["currency1"];
    fee: number;
    tickSpacing: number;
    hooks: V4InitializeEvent["hooks"];
    sqrtPriceX96: bigint;
    tick: number;
  }>([V4_INITIALIZE_EVENT], log, "Initialize");
  if (!args) return null;
  return {
    poolId: args.id,
    currency0: args.currency0,
    currency1: args.currency1,
    fee: Number(args.fee),
    tickSpacing: Number(args.tickSpacing),
    hooks: args.hooks,
    sqrtPriceX96: args.sqrtPriceX96,
    tick: Number(args.tick),
  };
}

export function decodeV4Swap(log: { data: Hex; topics: readonly Hex[] }): V4SwapDecoded | null {
  const args = decode<{
    id: Hex;
    sender: V4SwapDecoded["sender"];
    amount0: bigint;
    amount1: bigint;
    sqrtPriceX96: bigint;
    liquidity: bigint;
    tick: number;
    fee: number;
  }>([V4_SWAP_EVENT], log, "Swap");
  if (!args) return null;
  return {
    poolId: args.id,
    sender: args.sender,
    amount0: args.amount0,
    amount1: args.amount1,
    sqrtPriceX96: args.sqrtPriceX96,
    liquidity: args.liquidity,
    tick: Number(args.tick),
    fee: Number(args.fee),
  };
}

export function decodeV4ModifyLiquidity(log: { data: Hex; topics: readonly Hex[] }): V4ModifyLiquidityDecoded | null {
  const args = decode<{
    id: Hex;
    sender: V4ModifyLiquidityDecoded["sender"];
    tickLower: number;
    tickUpper: number;
    liquidityDelta: bigint;
    salt: Hex;
  }>([V4_MODIFY_LIQUIDITY_EVENT], log, "ModifyLiquidity");
  if (!args) return null;
  return {
    poolId: args.id,
    sender: args.sender,
    tickLower: Number(args.tickLower),
    tickUpper: Number(args.tickUpper),
    liquidityDelta: args.liquidityDelta,
    salt: args.salt,
  };
}

export function decodeV2PairCreated(log: {
  data?: Hex;
  topics?: readonly Hex[];
  args?: unknown;
}): V2PairCreatedDecoded | null {
  return (
    decodeV2PairCreatedFromTopics(log) ??
    decodeV2PairCreatedFromArgs(log.args) ??
    decodeV2FromAbi(V2_PAIR_CREATED_EVENT, log) ??
    decodeV2FromAbi(V2_PAIR_CREATED_EVENT_UNNAMED, log)
  );
}

export function v2PairCreatedSkipReason(log: { data?: Hex; topics?: readonly Hex[] }): string {
  if (decodeV2PairCreated(log)) return "";
  const topics = log.topics ?? [];
  if (!topics[0]) return "missing_topic0";
  if (topics[0].toLowerCase() !== V2_PAIR_CREATED_TOPIC.toLowerCase()) return "unexpected_topic0";
  if (!addressFromTopic(topics[1])) return "missing_token0";
  if (!addressFromTopic(topics[2])) return "missing_token1";
  if (!pairFromData(log.data)) return "missing_pair";
  return "undecodable_pair_created";
}

function decodeV2PairCreatedFromTopics(log: { data?: Hex; topics?: readonly Hex[] }): V2PairCreatedDecoded | null {
  const topics = log.topics ?? [];
  if (!topics[0] || topics[0].toLowerCase() !== V2_PAIR_CREATED_TOPIC.toLowerCase()) return null;
  const token0 = addressFromTopic(topics[1]);
  const token1 = addressFromTopic(topics[2]);
  const pair = pairFromData(log.data);
  if (!token0 || !token1 || !pair) return null;
  return { token0, token1, pair };
}

function decodeV2FromAbi(
  abiItem: typeof V2_PAIR_CREATED_EVENT | typeof V2_PAIR_CREATED_EVENT_UNNAMED,
  log: { data?: Hex; topics?: readonly Hex[] },
): V2PairCreatedDecoded | null {
  if (!log.data || !log.topics?.length) return null;
  const args = decode<Record<string, unknown> | readonly unknown[]>([abiItem], { data: log.data, topics: log.topics }, "PairCreated");
  return decodeV2PairCreatedFromArgs(args);
}

function decodeV2PairCreatedFromArgs(args: unknown): V2PairCreatedDecoded | null {
  if (args == null) return null;
  if (Array.isArray(args)) {
    return asV2PairCreated(args[0], args[1], args[2]);
  }
  if (typeof args !== "object") return null;
  const rec = args as Record<string, unknown>;
  return asV2PairCreated(
    rec.token0 ?? rec[0],
    rec.token1 ?? rec[1],
    rec.pair ?? rec[2],
  );
}

function asV2PairCreated(token0: unknown, token1: unknown, pair: unknown): V2PairCreatedDecoded | null {
  if (typeof token0 !== "string" || typeof token1 !== "string" || typeof pair !== "string") return null;
  if (!isAddress(token0) || !isAddress(token1) || !isAddress(pair)) return null;
  return { token0, token1, pair };
}

function addressFromTopic(topic: Hex | undefined): Address | null {
  if (!topic || !/^0x[0-9a-fA-F]{64}$/.test(topic)) return null;
  const candidate = `0x${topic.slice(26)}`;
  return isAddress(candidate) ? candidate : null;
}

function pairFromData(data: Hex | undefined): Address | null {
  if (!data || data === "0x") return null;
  const hex = data.startsWith("0x") ? data.slice(2) : data;
  if (hex.length < 64) return null;
  const candidate = `0x${hex.slice(24, 64)}`;
  return isAddress(candidate) ? candidate : null;
}

export function decodeV2Swap(log: { data: Hex; topics: readonly Hex[] }): V2SwapDecoded | null {
  const args = decode<{
    sender: V2SwapDecoded["sender"];
    amount0In: bigint;
    amount1In: bigint;
    amount0Out: bigint;
    amount1Out: bigint;
    to: V2SwapDecoded["to"];
  }>([V2_SWAP_EVENT], log, "Swap");
  if (!args) return null;
  return args;
}

export function decodeV2Sync(log: { data: Hex; topics: readonly Hex[] }): V2SyncDecoded | null {
  const args = decode<{ reserve0: bigint; reserve1: bigint }>([V2_SYNC_EVENT], log, "Sync");
  if (!args) return null;
  return args;
}

export function decodeV2Mint(log: { data: Hex; topics: readonly Hex[] }): V2MintDecoded | null {
  const args = decode<{
    sender: V2MintDecoded["sender"];
    amount0: bigint;
    amount1: bigint;
  }>([V2_MINT_EVENT], log, "Mint");
  if (!args || !isAddress(args.sender)) return null;
  return args;
}

export function decodeV2Burn(log: { data: Hex; topics: readonly Hex[] }): V2BurnDecoded | null {
  const args = decode<{
    sender: V2BurnDecoded["sender"];
    amount0: bigint;
    amount1: bigint;
    to: V2BurnDecoded["to"];
  }>([V2_BURN_EVENT], log, "Burn");
  if (!args || !isAddress(args.sender) || !isAddress(args.to)) return null;
  return args;
}

export function decodeV3PoolCreated(log: { data: Hex; topics: readonly Hex[] }): V3PoolCreatedDecoded | null {
  const args = decode<{
    token0: Address;
    token1: Address;
    fee: number;
    tickSpacing: number;
    pool: Address;
  }>([V3_POOL_CREATED_EVENT], log, "PoolCreated");
  if (!args || !isAddress(args.token0) || !isAddress(args.token1) || !isAddress(args.pool)) return null;
  return {
    token0: args.token0,
    token1: args.token1,
    fee: Number(args.fee),
    tickSpacing: Number(args.tickSpacing),
    pool: args.pool,
  };
}

export function decodeV3Swap(log: { data: Hex; topics: readonly Hex[] }): V3SwapDecoded | null {
  const args = decode<{
    sender: Address;
    recipient: Address;
    amount0: bigint;
    amount1: bigint;
    sqrtPriceX96: bigint;
    liquidity: bigint;
    tick: number;
  }>([V3_SWAP_EVENT], log, "Swap");
  if (!args || !isAddress(args.sender) || !isAddress(args.recipient)) return null;
  return { ...args, tick: Number(args.tick) };
}

export function decodeV3Mint(log: { data: Hex; topics: readonly Hex[] }): V3LiquidityDecoded | null {
  return decodeV3Liquidity([V3_MINT_EVENT], log, "Mint");
}

export function decodeV3Burn(log: { data: Hex; topics: readonly Hex[] }): V3LiquidityDecoded | null {
  return decodeV3Liquidity([V3_BURN_EVENT], log, "Burn");
}

function decodeV3Liquidity(
  abi: readonly unknown[],
  log: { data: Hex; topics: readonly Hex[] },
  eventName: "Mint" | "Burn",
): V3LiquidityDecoded | null {
  const args = decode<{
    owner: Address;
    tickLower: number;
    tickUpper: number;
    amount: bigint;
    amount0: bigint;
    amount1: bigint;
  }>(abi, log, eventName);
  if (!args || !isAddress(args.owner)) return null;
  return {
    owner: args.owner,
    tickLower: Number(args.tickLower),
    tickUpper: Number(args.tickUpper),
    amount: args.amount,
    amount0: args.amount0,
    amount1: args.amount1,
  };
}
