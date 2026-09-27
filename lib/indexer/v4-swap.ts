/**
 * Pure Uniswap V4 PoolManager Swap normalization for PairFi.
 * Server-safe: no React, no feature-flag, no router membership test.
 *
 * Event amounts are the swap() BalanceDelta accounted to msg.sender:
 *   negative = caller paid that currency (input, fee-inclusive)
 *   positive = caller received that currency (output)
 * `sender` is the unlock/swap caller (usually a router), not the user wallet.
 */
import { decodeEventLog, getAddress, isAddress, parseAbiItem, type Address, type Hex } from "viem";
import { PoolManagerAbi } from "@/lib/abis";
import { PAIRFI_LAUNCHED_TOKEN_DECIMALS } from "@/lib/trading/v4/constants";
import { reconstructPoolKey } from "@/lib/trading/v4/pool-key";
import {
  HISTORICAL_UNIVERSAL_ROUTER_4663,
  UNISWAP_V4_ROBINHOOD_4663,
} from "@/lib/chain/uniswap";
import { isNonZeroBytes32, normalizeAddress, normalizeBytes32 } from "@/lib/graduation";

export const POOL_MANAGER_SWAP_EVENT = parseAbiItem(
  "event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)",
);

export const POOL_MANAGER_SWAP_ABI = PoolManagerAbi;

/** keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)") */
export const POOL_MANAGER_SWAP_SIGNATURE =
  "Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)" as const;

export const UNOFFICIAL_UNIVERSAL_ROUTER_4663 = "0x53bf6b0684ec7ef91e1387da3d1a1769bc5a6f77" as Address;

export const V4_INDEXER_INFRA_WALLETS: Address[] = [
  UNISWAP_V4_ROBINHOOD_4663.poolManager,
  UNISWAP_V4_ROBINHOOD_4663.universalRouter,
  UNISWAP_V4_ROBINHOOD_4663.permit2,
  HISTORICAL_UNIVERSAL_ROUTER_4663,
  UNOFFICIAL_UNIVERSAL_ROUTER_4663,
].map((a) => a.toLowerCase() as Address);

export type V4SwapEvent = {
  poolId: Hex;
  sender: Address;
  amount0: bigint;
  amount1: bigint;
  feePips: number;
};

export type V4SidecarIntegrity = {
  poolId?: string | null;
  hook?: string | null;
  fee?: number | null;
  tickSpacing?: number | null;
  currency0?: string | null;
  currency1?: string | null;
  locker?: string | null;
};

export type V4SwapPairInput = {
  pairId: string;
  baseToken: string;
  quoteAsset: string;
  baseDecimals?: number | null;
  quoteDecimals?: number | null;
  v4: V4SidecarIntegrity | null;
};

export type NormalizedV4Trade = {
  pairId: string;
  poolId: Hex;
  wallet: Address;
  side: "BUY" | "SELL";
  venue: "V4";
  amountIn: bigint;
  amountOut: bigint;
  baseAmount: bigint;
  quoteAmount: bigint;
  fee: 0n;
  poolFeePips: number;
  baseIsCurrency0: boolean;
  eventSender: Address;
};

export type V4SwapDecision =
  | { status: "indexed"; trade: NormalizedV4Trade }
  | { status: "ignored"; reason: V4SkipReason };

export type V4SkipReason =
  | "unknown_pool"
  | "missing_sidecar"
  | "poolkey_integrity"
  | "poolid_mismatch"
  | "bad_deltas"
  | "unattributed";

export function uniqueTradeKey(txHash: string, logIndex: number): string {
  return `${txHash.toLowerCase()}:${logIndex}`;
}

export function rememberTrade(seen: Set<string>, txHash: string, logIndex: number): boolean {
  const key = uniqueTradeKey(txHash, logIndex);
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}

export function resolvePairFiPoolId(poolId: string | null | undefined, membership: Map<string, string>): string | null {
  const id = normalizeBytes32(poolId);
  if (!id) return null;
  return membership.get(id) ?? null;
}

export function isV4InfrastructureWallet(
  wallet: string | null | undefined,
  extra: Array<string | null | undefined> = [],
): boolean {
  const w = normalizeAddress(wallet);
  if (!w) return true;
  if (V4_INDEXER_INFRA_WALLETS.includes(w as Address)) return true;
  return extra.some((addr) => normalizeAddress(addr) === w);
}

/**
 * PairFi trader is transaction.from after independent fork verification.
 * Never falls back to Swap.sender (router / unlock caller).
 */
export function attributeV4Trader(input: {
  txFrom?: string | null;
  eventSender?: string | null;
  extraInfra?: Array<string | null | undefined>;
}): Address | null {
  void input.eventSender;
  const from = normalizeAddress(input.txFrom);
  if (!from || !isAddress(from)) return null;
  if (isV4InfrastructureWallet(from, input.extraInfra)) return null;
  return from as Address;
}

export function absInt(value: bigint): bigint {
  return value < 0n ? -value : value;
}

export function mapSwapDeltas(input: {
  amount0: bigint;
  amount1: bigint;
  baseIsCurrency0: boolean;
}):
  | { ok: true; side: "BUY" | "SELL"; baseAmount: bigint; quoteAmount: bigint; amountIn: bigint; amountOut: bigint }
  | { ok: false; reason: "bad_deltas" } {
  const baseDelta = input.baseIsCurrency0 ? input.amount0 : input.amount1;
  const quoteDelta = input.baseIsCurrency0 ? input.amount1 : input.amount0;
  if (baseDelta === 0n || quoteDelta === 0n) return { ok: false, reason: "bad_deltas" };
  if (baseDelta > 0n && quoteDelta < 0n) {
    const baseAmount = absInt(baseDelta);
    const quoteAmount = absInt(quoteDelta);
    return { ok: true, side: "BUY", baseAmount, quoteAmount, amountIn: quoteAmount, amountOut: baseAmount };
  }
  if (baseDelta < 0n && quoteDelta > 0n) {
    const baseAmount = absInt(baseDelta);
    const quoteAmount = absInt(quoteDelta);
    return { ok: true, side: "SELL", baseAmount, quoteAmount, amountIn: baseAmount, amountOut: quoteAmount };
  }
  return { ok: false, reason: "bad_deltas" };
}

export function evaluateV4Swap(input: {
  event: V4SwapEvent;
  pair: V4SwapPairInput | null;
  txFrom?: string | null;
}): V4SwapDecision {
  if (!input.pair) return { status: "ignored", reason: "unknown_pool" };
  if (!input.pair.v4 || !isNonZeroBytes32(input.pair.v4.poolId)) {
    return { status: "ignored", reason: "missing_sidecar" };
  }

  const routing = reconstructPoolKey({
    baseToken: input.pair.baseToken,
    quoteToken: input.pair.quoteAsset,
    baseDecimals: input.pair.baseDecimals ?? PAIRFI_LAUNCHED_TOKEN_DECIMALS,
    quoteDecimals: input.pair.quoteDecimals,
    v4: input.pair.v4,
  });
  if (!routing.ok) return { status: "ignored", reason: "poolkey_integrity" };

  const eventPoolId = normalizeBytes32(input.event.poolId);
  if (!eventPoolId || eventPoolId !== routing.poolId.toLowerCase()) {
    return { status: "ignored", reason: "poolid_mismatch" };
  }

  const baseIsCurrency0 = routing.poolKey.currency0.toLowerCase() === routing.baseToken.toLowerCase();
  const mapped = mapSwapDeltas({
    amount0: input.event.amount0,
    amount1: input.event.amount1,
    baseIsCurrency0,
  });
  if (!mapped.ok) return { status: "ignored", reason: mapped.reason };

  const wallet = attributeV4Trader({
    txFrom: input.txFrom,
    eventSender: input.event.sender,
    extraInfra: [input.pair.v4.hook, input.pair.v4.locker],
  });
  if (!wallet) return { status: "ignored", reason: "unattributed" };

  const feePips = Number(input.event.feePips);
  if (!Number.isFinite(feePips) || feePips < 0 || feePips > 0xffffff) {
    return { status: "ignored", reason: "bad_deltas" };
  }

  return {
    status: "indexed",
    trade: {
      pairId: input.pair.pairId,
      poolId: routing.poolId,
      wallet,
      side: mapped.side,
      venue: "V4",
      amountIn: mapped.amountIn,
      amountOut: mapped.amountOut,
      baseAmount: mapped.baseAmount,
      quoteAmount: mapped.quoteAmount,
      fee: 0n,
      poolFeePips: feePips,
      baseIsCurrency0,
      eventSender: getAddress(input.event.sender),
    },
  };
}

export function decodePoolManagerSwap(log: {
  data: Hex;
  topics: readonly Hex[] | [Hex, ...Hex[]];
}): V4SwapEvent | null {
  try {
    const decoded = decodeEventLog({
      abi: PoolManagerAbi,
      data: log.data,
      topics: log.topics as [Hex, ...Hex[]],
    });
    if (decoded.eventName !== "Swap") return null;
    const args = decoded.args;
    const poolId = normalizeBytes32(args.id);
    if (!poolId) return null;
    return {
      poolId: poolId as Hex,
      sender: args.sender,
      amount0: args.amount0,
      amount1: args.amount1,
      feePips: Number(args.fee),
    };
  } catch {
    return null;
  }
}
