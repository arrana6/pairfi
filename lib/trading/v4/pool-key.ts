import { encodeAbiParameters, getAddress, isAddress, keccak256, type Address, type Hex } from "viem";
import { isNonZeroBytes32, normalizeAddress, normalizeBytes32, sortedCurrencies } from "@/lib/graduation";
import { V4_ROUTE_MISMATCH, V4_ROUTING_METADATA_UNAVAILABLE } from "./constants";

export type V4PoolKey = {
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
};

export type V4RoutingInput = {
  baseToken?: string | null;
  quoteToken?: string | null;
  baseDecimals?: number | null;
  quoteDecimals?: number | null;
  v4?: {
    poolId?: string | null;
    hook?: string | null;
    fee?: number | null;
    tickSpacing?: number | null;
    currency0?: string | null;
    currency1?: string | null;
  } | null;
};

export type V4RoutingReady = {
  ok: true;
  poolKey: V4PoolKey;
  poolId: Hex;
  baseToken: Address;
  quoteToken: Address;
  baseDecimals: number;
  quoteDecimals: number;
};

export type V4RoutingBlocked = {
  ok: false;
  code: "METADATA_UNAVAILABLE" | "POOL_ID_MISMATCH";
  message: string;
};

export type V4RoutingResult = V4RoutingReady | V4RoutingBlocked;

function isFiniteInt(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value);
}

function asAddress(value: string | null | undefined): Address | null {
  const normalized = normalizeAddress(value);
  if (!normalized || !isAddress(normalized)) return null;
  return getAddress(normalized);
}

/** Uniswap V4 PoolId.toId: keccak256 of the five static PoolKey words. */
export function derivePoolId(key: V4PoolKey): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "address" },
        { type: "address" },
        { type: "uint24" },
        { type: "int24" },
        { type: "address" },
      ],
      [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
    ),
  );
}

export function reconstructPoolKey(input: V4RoutingInput): V4RoutingResult {
  const baseToken = asAddress(input.baseToken);
  const quoteToken = asAddress(input.quoteToken);
  const hook = asAddress(input.v4?.hook);
  const poolId = normalizeBytes32(input.v4?.poolId);
  const fee = input.v4?.fee;
  const tickSpacing = input.v4?.tickSpacing;
  const baseDecimals = input.baseDecimals;
  const quoteDecimals = input.quoteDecimals;

  if (
    !baseToken ||
    !quoteToken ||
    !hook ||
    !poolId ||
    !isNonZeroBytes32(poolId) ||
    !isFiniteInt(fee) ||
    fee < 0 ||
    fee > 0xffffff ||
    !isFiniteInt(tickSpacing) ||
    tickSpacing === 0 ||
    tickSpacing < -8388608 ||
    tickSpacing > 8388607 ||
    !isFiniteInt(baseDecimals) ||
    !isFiniteInt(quoteDecimals) ||
    baseDecimals < 0 ||
    quoteDecimals < 0 ||
    baseToken.toLowerCase() === quoteToken.toLowerCase()
  ) {
    return { ok: false, code: "METADATA_UNAVAILABLE", message: V4_ROUTING_METADATA_UNAVAILABLE };
  }

  const sorted = sortedCurrencies(baseToken, quoteToken);
  const sidecar0 = normalizeAddress(input.v4?.currency0);
  const sidecar1 = normalizeAddress(input.v4?.currency1);
  if (sidecar0 && sidecar0 !== sorted.currency0) {
    return { ok: false, code: "POOL_ID_MISMATCH", message: V4_ROUTE_MISMATCH };
  }
  if (sidecar1 && sidecar1 !== sorted.currency1) {
    return { ok: false, code: "POOL_ID_MISMATCH", message: V4_ROUTE_MISMATCH };
  }

  const poolKey: V4PoolKey = {
    currency0: getAddress(sorted.currency0),
    currency1: getAddress(sorted.currency1),
    fee,
    tickSpacing,
    hooks: hook,
  };
  const derived = derivePoolId(poolKey);
  if (derived.toLowerCase() !== poolId.toLowerCase()) {
    return { ok: false, code: "POOL_ID_MISMATCH", message: V4_ROUTE_MISMATCH };
  }

  return {
    ok: true,
    poolKey,
    poolId: derived,
    baseToken,
    quoteToken,
    baseDecimals,
    quoteDecimals,
  };
}

export function zeroForOne(key: V4PoolKey, tokenIn: Address): boolean {
  const token = getAddress(tokenIn);
  if (token === key.currency0) return true;
  if (token === key.currency1) return false;
  throw new Error("Input token is not a currency in this V4 pool.");
}

export function otherCurrency(key: V4PoolKey, tokenIn: Address): Address {
  return zeroForOne(key, tokenIn) ? key.currency1 : key.currency0;
}
