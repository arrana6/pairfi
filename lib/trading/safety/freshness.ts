/**
 * Market-data freshness. Default deny until an explicit maximum age is configured.
 * Discovery rows, cached quotes, and fixture labels never count as fresh by themselves.
 */

export const FRESHNESS_REASON = {
  FRESHNESS_UNCONFIGURED: "FRESHNESS_UNCONFIGURED",
  MARKET_DATA_MISSING: "MARKET_DATA_MISSING",
  MARKET_DATA_INVALID: "MARKET_DATA_INVALID",
  MARKET_DATA_STALE: "MARKET_DATA_STALE",
  MARKET_DATA_SOURCE_UNTRUSTED: "MARKET_DATA_SOURCE_UNTRUSTED",
} as const;

export type FreshnessReasonCode = (typeof FRESHNESS_REASON)[keyof typeof FRESHNESS_REASON];

export type FreshnessReason = {
  code: FreshnessReasonCode;
  message: string;
};

export type MarketDataFreshnessConfig = {
  maxAgeMs: number | null;
};

export type MarketDataSnapshot = {
  marketId: string;
  observedAt: Date | null;
  valid: boolean;
  source: string;
};

export type FreshnessDecision = {
  fresh: boolean;
  reasons: FreshnessReason[];
};

const REASON_MESSAGE: Record<FreshnessReasonCode, string> = {
  FRESHNESS_UNCONFIGURED: "Market-data freshness limits are not configured.",
  MARKET_DATA_MISSING: "Market data is missing for this market.",
  MARKET_DATA_INVALID: "Market data is invalid or does not match this market.",
  MARKET_DATA_STALE: "Market data is missing a timestamp or is no longer recent.",
  MARKET_DATA_SOURCE_UNTRUSTED: "Market data did not come from an accepted offline or verified source.",
};

const TRUSTED_MARKET_DATA_SOURCES = new Set([
  "offline-trading-fixture",
  "offline-testnet-trading-fixture",
  "verified-market-data",
  "independent-market-data",
  "verified-testnet-quote",
]);

function reason(code: FreshnessReasonCode): FreshnessReason {
  return { code, message: REASON_MESSAGE[code] };
}

function push(reasons: FreshnessReason[], code: FreshnessReasonCode) {
  if (!reasons.some((item) => item.code === code)) reasons.push(reason(code));
}

export function freshnessConfigReady(
  config: MarketDataFreshnessConfig | null,
): config is MarketDataFreshnessConfig & { maxAgeMs: number } {
  return config != null && Number.isInteger(config.maxAgeMs) && (config.maxAgeMs as number) > 0;
}

export function evaluateMarketDataFreshness(input: {
  marketId: string;
  snapshot: MarketDataSnapshot | null;
  config: MarketDataFreshnessConfig | null;
  now: Date;
}): FreshnessDecision {
  const reasons: FreshnessReason[] = [];

  if (!freshnessConfigReady(input.config)) {
    push(reasons, FRESHNESS_REASON.FRESHNESS_UNCONFIGURED);
  }

  const snapshot = input.snapshot;
  if (!snapshot) {
    push(reasons, FRESHNESS_REASON.MARKET_DATA_MISSING);
    return { fresh: false, reasons };
  }

  if (snapshot.valid !== true || snapshot.marketId !== input.marketId) {
    push(reasons, FRESHNESS_REASON.MARKET_DATA_INVALID);
  }

  const source = snapshot.source.trim().toLowerCase();
  if (!TRUSTED_MARKET_DATA_SOURCES.has(source)) {
    push(reasons, FRESHNESS_REASON.MARKET_DATA_SOURCE_UNTRUSTED);
  }

  const observedAt = snapshot.observedAt;
  if (!(observedAt instanceof Date) || Number.isNaN(observedAt.getTime()) || observedAt.getTime() > input.now.getTime()) {
    push(reasons, FRESHNESS_REASON.MARKET_DATA_STALE);
  } else if (freshnessConfigReady(input.config) && input.now.getTime() - observedAt.getTime() > input.config.maxAgeMs) {
    push(reasons, FRESHNESS_REASON.MARKET_DATA_STALE);
  }

  return { fresh: reasons.length === 0, reasons };
}
