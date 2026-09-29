/**
 * PairFi AI DYOR constants.
 * Confidence is evidence quality only — never a safety or investment score.
 */

export const INTEL_WINDOWS = ["1h", "6h", "24h", "7d"] as const;
export type IntelWindowId = (typeof INTEL_WINDOWS)[number];

export const INTEL_WINDOW_MS: Record<IntelWindowId, number> = {
  "1h": 60 * 60 * 1000,
  "6h": 6 * 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
};

export const CHANGE_WINDOWS = ["1h", "6h", "24h"] as const;
export type ChangeWindowId = (typeof CHANGE_WINDOWS)[number];

export const SOURCE_TYPE = {
  PAIRFI_INDEX: "PAIRFI_INDEX",
  ROBINHOOD_RPC: "ROBINHOOD_RPC",
  BLOCKSCOUT: "BLOCKSCOUT",
  COINGECKO: "COINGECKO",
  COINMARKETCAP: "COINMARKETCAP",
  PROJECT_WEBSITE: "PROJECT_WEBSITE",
  X: "X",
  GITHUB: "GITHUB",
} as const;

export type IntelSourceType = (typeof SOURCE_TYPE)[keyof typeof SOURCE_TYPE];

export const SOURCE_NAME: Record<IntelSourceType, string> = {
  PAIRFI_INDEX: "PairFi index",
  ROBINHOOD_RPC: "Robinhood RPC",
  BLOCKSCOUT: "Blockscout",
  COINGECKO: "CoinGecko",
  COINMARKETCAP: "CoinMarketCap",
  PROJECT_WEBSITE: "Project website",
  X: "X",
  GITHUB: "GitHub",
};

export const AVAILABILITY = {
  AVAILABLE: "available",
  NOT_AVAILABLE: "not_available",
  UNAVAILABLE: "unavailable",
  AUTH_REQUIRED: "auth_required",
  NOT_FOUND: "not_found",
  AMBIGUOUS: "ambiguous",
  FOUND: "found",
} as const;

export type AvailabilityState = (typeof AVAILABILITY)[keyof typeof AVAILABILITY];

export const PROVIDER_STATUS = {
  FOUND: "FOUND",
  NOT_FOUND: "NOT_FOUND",
  UNAVAILABLE: "UNAVAILABLE",
  AMBIGUOUS: "AMBIGUOUS",
  AUTH_REQUIRED: "AUTH_REQUIRED",
  INTERFACE_ONLY: "INTERFACE_ONLY",
} as const;

export type ProviderStatus = (typeof PROVIDER_STATUS)[keyof typeof PROVIDER_STATUS];

export const EVIDENCE_QUALITY = {
  HIGH: "high",
  MEDIUM: "medium",
  LOW: "low",
  UNAVAILABLE: "unavailable",
} as const;

export type EvidenceQuality = (typeof EVIDENCE_QUALITY)[keyof typeof EVIDENCE_QUALITY];

/** Evidence quality labels. Not token safety, not buy confidence. */
export const EVIDENCE_QUALITY_NOTE =
  "evidenceQuality describes completeness of supporting evidence, not token safety or investment confidence.";

export const WALLET_LABEL_PREFIX = "wallet";
export const DEPLOYER_ASSOCIATED = "deployer-associated address";
export const PAIRFI_INDEXED_CREATOR = "PairFi-indexed creator address";

export const LARGE_SWAP_MIN_SAMPLE = 8;
export const LARGE_SWAP_PERCENTILE = 0.9;
export const TOP_WALLET_LIMIT = 5;
export const NET_FLOW_LIMIT = 10;
export const REPEATED_MIN = 2;

export const INTEL_CACHE_TTL = {
  /** Hot market report. Keep short so rapidly changing prices are not frozen. */
  reportHotMs: 20_000,
  identityMs: 10 * 60_000,
  externalMs: 15 * 60_000,
} as const;

export const MAX_SWAPS_LOADED = 2_500;
export const MAX_CANDLES_LOADED = 500;
export const MAX_LIQUIDITY_SNAPSHOTS_PER_MARKET = 200;
export const MAX_HOLDERS_LOADED = 50;
/** Full-history replay cap. Larger tokens are read from stored balances, not a chain rescan. */
export const MAX_TRANSFER_REPLAY = 5_000;
/** A balance or flow is large when it is at least this share of indexed total supply. */
export const LARGE_SUPPLY_SHARE = "0.01";
export const TRANSFER_INDEX_CHAIN_ID = 4663;

export const COINGECKO_PLATFORM_BY_CHAIN: Record<number, string> = {
  4663: "robinhood",
};

export const CMC_ENV_VAR = "CMC_API_KEY";
export const X_ENV_VAR = "X_BEARER_TOKEN";

export const FORBIDDEN_INTEL_FIELDS = [
  "buyRecommendation",
  "sellRecommendation",
  "riskScore",
  "safetyScore",
  "investmentScore",
  "scamScore",
  "buyConfidence",
  "sellConfidence",
  "tokenSafety",
  "investmentConfidence",
] as const;

export const FORBIDDEN_INTEL_PHRASES = [
  "good investment",
  "bad investment",
  "safe token",
  "guaranteed",
  "will pump",
  "buy now",
  "sell now",
] as const;
