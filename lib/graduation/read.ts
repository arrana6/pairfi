import { decideMarketGraduated, type MarketGraduatedDecision } from "./decide";
import { isNonZeroBytes32, normalizeAmmPool, type V4GraduationRecord } from "./model";

export type OnChainGraduation = {
  kind: "V2" | "V4" | "UNKNOWN";
  ammPool: string | null | undefined;
  v4: V4GraduationRecord | null;
  /** True only when `getPair` failed. Missing `getV4Graduation` is not a pair-state failure. */
  readFailed: boolean;
  /** Deployed PairRegistry predates V4, or the optional getter reverted. */
  v4CapabilityUnavailable: boolean;
};

export type PairRegistryRead<T> =
  | { status: "ok"; value: T }
  | { status: "unavailable" }
  | { status: "failed" };

const NETWORK_FAILURE = /timeout|econnrefused|enetunreach|network|fetch failed|http request|429|503|socket/;

function errorText(error: unknown): { name: string; message: string } {
  if (!error || typeof error !== "object") {
    return { name: "", message: String(error ?? "") };
  }
  const err = error as { name?: string; shortMessage?: string; message?: string; details?: string; cause?: unknown };
  const cause = err.cause && typeof err.cause === "object" ? (err.cause as { name?: string; shortMessage?: string; message?: string }) : null;
  return {
    name: `${err.name ?? ""} ${cause?.name ?? ""}`,
    message: `${err.shortMessage ?? ""} ${err.message ?? ""} ${err.details ?? ""} ${cause?.shortMessage ?? ""} ${cause?.message ?? ""}`,
  };
}

/**
 * Optional `getV4Graduation` is absent on the deployed 46630 PairRegistry.
 * Treat selector / execution reverts as "capability unavailable", not as a pair-state outage.
 * HTTP / timeout / transport failures are not optional-capability signals.
 */
export function isOptionalV4GetterUnavailable(error: unknown): boolean {
  const { name, message } = errorText(error);
  const combined = `${name} ${message}`.toLowerCase();
  if (NETWORK_FAILURE.test(combined) && !/reverted/.test(combined)) return false;
  if (
    /ContractFunctionExecutionError|ContractFunctionRevertedError|ContractFunctionZeroDataError|CallExecutionError|AbiDecodingError/.test(
      name,
    )
  ) {
    return true;
  }
  return /execution reverted|function returned no data|returned no data \("0x"\)|cannot decode|abi decoding|the contract function "getv4graduation" reverted/.test(
    combined,
  );
}

function sidecarIfPresent(existingV4?: boolean | V4GraduationRecord | null): V4GraduationRecord | null {
  if (!existingV4 || existingV4 === true) return null;
  return isNonZeroBytes32(existingV4.poolId) ? existingV4 : null;
}

/**
 * Combine independent PairRegistry reads.
 * `getPair` is authoritative for V2 `ammPool`. `getV4Graduation` is optional.
 */
export function classifyOnChainGraduation(input: {
  pair: PairRegistryRead<{ ammPool?: string | null }>;
  v4: PairRegistryRead<V4GraduationRecord | null>;
  existingV4?: boolean | V4GraduationRecord | null;
}): OnChainGraduation {
  const existing = sidecarIfPresent(input.existingV4);
  const hasExistingV4 = Boolean(existing) || input.existingV4 === true;
  const v4CapabilityUnavailable = input.v4.status === "unavailable";

  if (input.pair.status !== "ok") {
    return {
      kind: hasExistingV4 ? "V4" : "UNKNOWN",
      ammPool: hasExistingV4 ? null : undefined,
      v4: existing,
      readFailed: true,
      v4CapabilityUnavailable,
    };
  }

  const onChainV4 = input.v4.status === "ok" && input.v4.value && isNonZeroBytes32(input.v4.value.poolId) ? input.v4.value : null;
  if (onChainV4 || hasExistingV4) {
    return {
      kind: "V4",
      ammPool: null,
      v4: onChainV4 ?? existing,
      readFailed: false,
      v4CapabilityUnavailable,
    };
  }

  const ammPool = normalizeAmmPool(input.pair.value.ammPool);
  return {
    kind: ammPool ? "V2" : "UNKNOWN",
    ammPool,
    v4: null,
    readFailed: false,
    v4CapabilityUnavailable,
  };
}

/** Production MarketGraduated pipeline: classified on-chain reads → dual-path decision. */
export function decideFromOnChainGraduation(resolved: OnChainGraduation, eventAmmPool: string): MarketGraduatedDecision {
  return decideMarketGraduated({
    onChainAmmPool: resolved.ammPool,
    onChainV4PoolId: resolved.v4?.poolId,
    onChainLocker: resolved.v4?.locker,
    eventAmmPool,
    existingV4: Boolean(resolved.v4 && isNonZeroBytes32(resolved.v4.poolId)),
    readFailed: resolved.readFailed,
  });
}
