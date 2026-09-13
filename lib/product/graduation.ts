/**
 * Frontend graduation state. Dual-path: bonding curve, legacy V2 AMM, or Uniswap V4.
 * V4 is validly GRADUATED with ammPool = null. Do not treat that as still-on-curve.
 */
import {
  classifyGraduationKind,
  isAddressQuery,
  isNonZeroBytes32,
  isPoolIdQuery,
  normalizeAddress,
  normalizeAmmPool,
  normalizeBytes32,
  type GraduationKind,
} from "@/lib/graduation";

/** Official Uniswap V4 PoolManager on Robinhood 4663. Not a PairFi contract. PairFi is not deployed there. */
export const OFFICIAL_UNISWAP_V4_POOL_MANAGER_4663 = "0x8366a39CC670B4001A1121B8F6A443A643e40951";

export const IDENTITY_LABELS = {
  token: "Token Contract Address",
  curve: "Bonding Curve Address",
  v2Pool: "V2 Pool Address",
  v4PoolId: "V4 Pool ID",
  locker: "Graduation Locker",
  hook: "Graduation Hook",
} as const;

/** Demo fixtures only. Intentionally not local-fork PairFi addresses. */
export const FRONTEND_STATE_FIXTURES = {
  ACTIVE_CURVE: {
    status: "ACTIVE_CURVE",
    graduationKind: "NONE" as const,
    ammPool: null,
    v4: null,
  },
  V2_GRADUATED: {
    status: "GRADUATED",
    graduationKind: "V2" as const,
    ammPool: "0x3333333333333333333333333333333333333333",
    v4: null,
  },
  V4_GRADUATED: {
    status: "GRADUATED",
    graduationKind: "V4" as const,
    ammPool: null,
    v4: {
      poolId: `0x${"ab".repeat(32)}`,
      locker: "0x1111111111111111111111111111111111111111",
      hook: "0x2222222222222222222222222222222222222222",
    },
  },
  V4_GRADUATED_MINIMAL: {
    status: "GRADUATED",
    graduationKind: "V4" as const,
    ammPool: null,
    v4: { poolId: `0x${"ab".repeat(32)}` },
  },
  V4_PAUSED: {
    status: "PAUSED",
    graduationKind: "V4" as const,
    ammPool: null,
    v4: {
      poolId: `0x${"ab".repeat(32)}`,
      locker: "0x1111111111111111111111111111111111111111",
      hook: "0x2222222222222222222222222222222222222222",
    },
  },
  V4_DEPRECATED: {
    status: "DEPRECATED",
    graduationKind: "V4" as const,
    ammPool: null,
    v4: {
      poolId: `0x${"ab".repeat(32)}`,
      locker: "0x1111111111111111111111111111111111111111",
      hook: "0x2222222222222222222222222222222222222222",
    },
  },
} as const;

export type TradingVenue = "curve" | "v2" | "v4" | "none";

export type GraduationFields = {
  status: string;
  graduationKind?: GraduationKind | string | null;
  ammPool?: string | null;
  v4?: {
    poolId?: string | null;
    locker?: string | null;
    hook?: string | null;
    fee?: number | null;
    tickSpacing?: number | null;
    positionId?: string | null;
    currency0?: string | null;
    currency1?: string | null;
  } | null;
};

/** Operational statuses that can apply after a market has left the curve. */
export function isPostGraduationStatus(status: string): boolean {
  return status === "GRADUATED" || status === "PAUSED" || status === "DEPRECATED";
}

export function marketGraduationKind(market: GraduationFields): GraduationKind {
  if (market.graduationKind === "V4" || market.graduationKind === "V2" || market.graduationKind === "NONE") {
    return market.graduationKind;
  }
  return classifyGraduationKind({ ammPool: market.ammPool, v4: market.v4 });
}

/** V4 architecture after leaving the curve. Survives PAUSED / DEPRECATED. Never ACTIVE_CURVE. */
export function isV4Graduated(market: GraduationFields): boolean {
  return isPostGraduationStatus(market.status) && marketGraduationKind(market) === "V4";
}

/** Legacy V2 architecture after leaving the curve. Survives PAUSED / DEPRECATED. */
export function isV2Graduated(market: GraduationFields): boolean {
  return isPostGraduationStatus(market.status) && marketGraduationKind(market) === "V2";
}

export function isCurveLive(market: GraduationFields): boolean {
  return market.status === "ACTIVE_CURVE";
}

/**
 * Graduation / execution venue — independent of pause / deprecation.
 * ACTIVE_CURVE stays curve even if stray sidecar fields exist.
 * V4 never uses the bonding curve or the V2 router. Execution stays off unless the V4 flag is on.
 */
export function tradingVenue(market: GraduationFields): TradingVenue {
  if (market.status === "ACTIVE_CURVE") return "curve";
  if (!isPostGraduationStatus(market.status)) return "none";
  const kind = marketGraduationKind(market);
  if (kind === "V4") return "v4";
  if (kind === "V2") return "v2";
  return "none";
}

export type TradeExecutionOptions = {
  /** PAIRFI_ENABLE_V4_TRADING. Default false — V4 never executes without this. */
  v4TradingEnabled?: boolean;
};

/**
 * Execution gate. Preview lock overrides every venue.
 * Curve / legacy V2 may execute only while the market is not paused, deprecated, or graduating.
 * V4 executes only when the feature flag is on and the market is GRADUATED.
 */
export function canExecuteTrade(
  venue: TradingVenue,
  previewLockTrading = false,
  status?: string | null,
  options?: TradeExecutionOptions,
): boolean {
  if (previewLockTrading) return false;
  if (status === "PAUSED" || status === "DEPRECATED" || status === "GRADUATING" || status === "CREATED") return false;
  if (venue === "curve" || venue === "v2") return true;
  if (venue === "v4") return options?.v4TradingEnabled === true && (status === undefined || status === "GRADUATED");
  return false;
}

/**
 * Approve/spend target.
 * V4 ERC20 approve goes to Permit2 when supplied — never the V2 router, never the curve.
 * Without Permit2, V4 remains null so flag-off / unconfigured paths stay closed.
 */
export function tradeExecutionSpender(
  venue: TradingVenue,
  curve: string | null | undefined,
  router: string | null | undefined,
  permit2?: string | null,
): string | null {
  if (venue === "v2") return router ?? null;
  if (venue === "curve") return curve ?? null;
  if (venue === "v4") return permit2 ?? null;
  return null;
}

export function marketStatusLabel(status: string, graduationKind?: GraduationKind | string | null): string {
  if (status === "ACTIVE_CURVE") return "Bonding Curve";
  if (status === "GRADUATED") {
    if (graduationKind === "V4") return "Graduated · V4";
    if (graduationKind === "V2") return "Graduated · V2";
    return "Graduated";
  }
  return "";
}

export function graduationArchitectureLabel(kind: GraduationKind | string | null | undefined): string | null {
  if (kind === "V4") return "Graduated · V4";
  if (kind === "V2") return "Graduated · V2";
  return null;
}

export function adminPoolKindLabel(market: GraduationFields): string {
  if (isV4Graduated(market)) return "Uniswap V4";
  if (isV2Graduated(market)) return "Uniswap V2";
  return "—";
}

export function afterGraduationFeeCopy(market: GraduationFields): { label: string; value: string } {
  if (isV4Graduated(market)) {
    return { label: "V4 pool fee", value: `${formatV4FeeTier(market.v4?.fee)} · stays in-pool` };
  }
  return { label: "V2 LP fee (after graduation)", value: "0.30%" };
}

/** Uniswap V4 fee is hundredths of a bip (3000 = 0.30%). */
export function formatV4FeeTier(fee: number | null | undefined): string {
  if (fee == null || !Number.isFinite(fee)) return "—";
  return `${(fee / 10_000).toFixed(2)}%`;
}

/** Optional V4 tick spacing. Missing / non-finite → em dash. Never `undefined` / `null` / invented 0. */
export function formatV4TickSpacing(tickSpacing: number | null | undefined): string {
  if (tickSpacing == null || !Number.isFinite(tickSpacing)) return "—";
  return String(tickSpacing);
}

export function shortBytes32(value: string, chars = 4): string {
  if (!value) return "";
  return `${value.slice(0, chars + 2)}...${value.slice(-chars)}`;
}

export function isV4PoolId(value: string | null | undefined): boolean {
  return isNonZeroBytes32(value);
}

export function hasGraduationDust(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    return BigInt(value) > 0n;
  } catch {
    return false;
  }
}

export type SearchMatchKind = "v4-pool-id" | "v4-locker" | "v4-hook" | "v2-pool";

export function searchMatchKind(
  query: string,
  market: {
    ammPool?: string | null;
    v4?: { poolId?: string | null; locker?: string | null; hook?: string | null } | null;
  },
): SearchMatchKind | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  if (isPoolIdQuery(q) && normalizeBytes32(market.v4?.poolId) === q) return "v4-pool-id";
  if (isAddressQuery(q)) {
    if (normalizeAddress(market.v4?.locker) === q) return "v4-locker";
    if (normalizeAddress(market.v4?.hook) === q) return "v4-hook";
    if (normalizeAmmPool(market.ammPool) === q) return "v2-pool";
  }
  return null;
}

export function searchMatchLabel(kind: SearchMatchKind | null): string | null {
  switch (kind) {
    case "v4-pool-id":
      return IDENTITY_LABELS.v4PoolId;
    case "v4-locker":
      return IDENTITY_LABELS.locker;
    case "v4-hook":
      return IDENTITY_LABELS.hook;
    case "v2-pool":
      return IDENTITY_LABELS.v2Pool;
    default:
      return null;
  }
}

export function looksLikeContractAddress(query: string): boolean {
  return isAddressQuery(query.trim());
}

export function looksLikeV4PoolId(query: string): boolean {
  return isPoolIdQuery(query.trim());
}
