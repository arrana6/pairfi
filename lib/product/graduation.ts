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
} as const;

export type TradingVenue = "curve" | "v2" | "v4" | "none";

export type GraduationFields = {
  status: string;
  graduationKind?: GraduationKind | string | null;
  ammPool?: string | null;
  v4?: { poolId?: string | null; locker?: string | null; hook?: string | null } | null;
};

export function marketGraduationKind(market: GraduationFields): GraduationKind {
  if (market.graduationKind === "V4" || market.graduationKind === "V2" || market.graduationKind === "NONE") {
    return market.graduationKind;
  }
  return classifyGraduationKind({ ammPool: market.ammPool, v4: market.v4 });
}

export function isV4Graduated(market: GraduationFields): boolean {
  return market.status === "GRADUATED" && marketGraduationKind(market) === "V4";
}

export function isV2Graduated(market: GraduationFields): boolean {
  return market.status === "GRADUATED" && marketGraduationKind(market) === "V2";
}

export function isCurveLive(market: GraduationFields): boolean {
  return market.status === "ACTIVE_CURVE";
}

/**
 * Venue the UI may execute against.
 * V4 is display-only until the later routing milestone — never curve, never V2 router.
 */
export function tradingVenue(market: GraduationFields): TradingVenue {
  if (market.status === "ACTIVE_CURVE") return "curve";
  if (market.status === "GRADUATED") {
    const kind = marketGraduationKind(market);
    if (kind === "V4") return "v4";
    if (kind === "V2") return "v2";
    return "none";
  }
  return "none";
}

/** Curve and legacy V2 may execute. V4 and preview-lock never execute from this DApp. */
export function canExecuteTrade(venue: TradingVenue, previewLockTrading = false): boolean {
  if (previewLockTrading) return false;
  return venue === "curve" || venue === "v2";
}

/** Approve/spend target. Null for V4 — never the V2 router, never the curve. */
export function tradeExecutionSpender(
  venue: TradingVenue,
  curve: string | null | undefined,
  router: string | null | undefined,
): string | null {
  if (venue === "v2") return router ?? null;
  if (venue === "curve") return curve ?? null;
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

/** Uniswap V4 fee is hundredths of a bip (3000 = 0.30%). */
export function formatV4FeeTier(fee: number | null | undefined): string {
  if (fee == null || !Number.isFinite(fee)) return "—";
  return `${(fee / 10_000).toFixed(2)}%`;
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
