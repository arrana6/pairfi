/**
 * Slippage and price-impact controls. Default deny until explicit caps exist.
 * These checks never build, sign, or submit a transaction.
 */
import { parsePlain } from "@/lib/decimal-plain";
import { amountOutMinimum } from "@/lib/trading/v4/slippage";

export const SLIPPAGE_REASON = {
  SLIPPAGE_UNCONFIGURED: "SLIPPAGE_UNCONFIGURED",
  SLIPPAGE_MISSING: "SLIPPAGE_MISSING",
  SLIPPAGE_EXCEEDED: "SLIPPAGE_EXCEEDED",
  PRICE_IMPACT_UNKNOWN: "PRICE_IMPACT_UNKNOWN",
  PRICE_IMPACT_EXCEEDED: "PRICE_IMPACT_EXCEEDED",
  QUOTE_OUTPUT_INVALID: "QUOTE_OUTPUT_INVALID",
} as const;

export type SlippageReasonCode = (typeof SLIPPAGE_REASON)[keyof typeof SLIPPAGE_REASON];

export type SlippageReason = {
  code: SlippageReasonCode;
  message: string;
};

export type SlippageImpactConfig = {
  maxSlippageBps: number | null;
  maxPriceImpactBps: number | null;
};

export type SlippageImpactQuote = {
  quotedOut: string | null;
  minOut: string | null;
  requestedSlippageBps: number | null;
  referencePrice: string | null;
  executionPrice: string | null;
};

export type SlippageImpactDecision = {
  allowed: boolean;
  minOut: string | null;
  priceImpactBps: string | null;
  reasons: SlippageReason[];
};

const REASON_MESSAGE: Record<SlippageReasonCode, string> = {
  SLIPPAGE_UNCONFIGURED: "Slippage and price-impact limits are not configured.",
  SLIPPAGE_MISSING: "A requested slippage tolerance is required.",
  SLIPPAGE_EXCEEDED: "Requested slippage is above the configured maximum.",
  PRICE_IMPACT_UNKNOWN: "Price impact cannot be calculated from the available quote.",
  PRICE_IMPACT_EXCEEDED: "Estimated price impact is above the configured maximum.",
  QUOTE_OUTPUT_INVALID: "Quoted output is missing or not a positive amount.",
};

function reason(code: SlippageReasonCode): SlippageReason {
  return { code, message: REASON_MESSAGE[code] };
}

function push(reasons: SlippageReason[], code: SlippageReasonCode) {
  if (!reasons.some((item) => item.code === code)) reasons.push(reason(code));
}

function positiveInteger(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function parsePositiveBigint(value: string | null | undefined): bigint | null {
  if (value == null || value.trim() === "") return null;
  if (!/^[0-9]+$/.test(value.trim())) return null;
  const parsed = BigInt(value.trim());
  return parsed > 0n ? parsed : null;
}

export function slippageConfigReady(
  config: SlippageImpactConfig | null,
): config is SlippageImpactConfig & { maxSlippageBps: number; maxPriceImpactBps: number } {
  return (
    config != null &&
    positiveInteger(config.maxSlippageBps) &&
    positiveInteger(config.maxPriceImpactBps) &&
    config.maxSlippageBps < 10_000 &&
    config.maxPriceImpactBps < 10_000
  );
}

export function priceImpactBps(referencePrice: string | null, executionPrice: string | null): string | null {
  const reference = parsePlain(referencePrice);
  const execution = parsePlain(executionPrice);
  if (!reference || !execution || reference.neg || execution.neg || reference.unscaled === 0n) return null;
  const scale = Math.max(reference.scale, execution.scale);
  const ref = reference.unscaled * 10n ** BigInt(scale - reference.scale);
  const exe = execution.unscaled * 10n ** BigInt(scale - execution.scale);
  const diff = exe > ref ? exe - ref : ref - exe;
  const scaled = diff * 10_000n;
  const truncated = scaled / ref;
  return (scaled % ref === 0n ? truncated : truncated + 1n).toString();
}

export function priceImpactExceeds(referencePrice: string | null, executionPrice: string | null, maxPriceImpactBps: number): boolean | null {
  const reference = parsePlain(referencePrice);
  const execution = parsePlain(executionPrice);
  if (!reference || !execution || reference.neg || execution.neg || reference.unscaled === 0n) return null;
  if (!Number.isInteger(maxPriceImpactBps) || maxPriceImpactBps <= 0) return null;
  const scale = Math.max(reference.scale, execution.scale);
  const ref = reference.unscaled * 10n ** BigInt(scale - reference.scale);
  const exe = execution.unscaled * 10n ** BigInt(scale - execution.scale);
  const diff = exe > ref ? exe - ref : ref - exe;
  return diff * 10_000n > BigInt(maxPriceImpactBps) * ref;
}

export function evaluateSlippageAndImpact(input: {
  config: SlippageImpactConfig | null;
  quote: SlippageImpactQuote | null;
}): SlippageImpactDecision {
  const reasons: SlippageReason[] = [];
  let minOut: string | null = null;
  let impact: string | null = null;

  if (!slippageConfigReady(input.config)) {
    push(reasons, SLIPPAGE_REASON.SLIPPAGE_UNCONFIGURED);
  }

  const quote = input.quote;
  if (!quote || !positiveInteger(quote.requestedSlippageBps) || quote.requestedSlippageBps >= 10_000) {
    push(reasons, SLIPPAGE_REASON.SLIPPAGE_MISSING);
  } else if (slippageConfigReady(input.config) && quote.requestedSlippageBps > input.config.maxSlippageBps) {
    push(reasons, SLIPPAGE_REASON.SLIPPAGE_EXCEEDED);
  }

  const quotedOut = parsePositiveBigint(quote?.quotedOut ?? null);
  if (quotedOut == null) {
    push(reasons, SLIPPAGE_REASON.QUOTE_OUTPUT_INVALID);
  } else if (quote && positiveInteger(quote.requestedSlippageBps) && quote.requestedSlippageBps < 10_000) {
    try {
      minOut = amountOutMinimum(quotedOut, BigInt(quote.requestedSlippageBps)).toString();
    } catch {
      push(reasons, SLIPPAGE_REASON.QUOTE_OUTPUT_INVALID);
    }
  }

  if (quote?.minOut != null && minOut != null && quote.minOut !== minOut) {
    const supplied = parsePositiveBigint(quote.minOut);
    if (supplied == null || supplied < BigInt(minOut)) {
      push(reasons, SLIPPAGE_REASON.SLIPPAGE_EXCEEDED);
    }
  }

  impact = priceImpactBps(quote?.referencePrice ?? null, quote?.executionPrice ?? null);
  const exceeds =
    slippageConfigReady(input.config) &&
    priceImpactExceeds(quote?.referencePrice ?? null, quote?.executionPrice ?? null, input.config.maxPriceImpactBps);
  if (impact == null || exceeds == null) {
    push(reasons, SLIPPAGE_REASON.PRICE_IMPACT_UNKNOWN);
  } else if (exceeds === true) {
    push(reasons, SLIPPAGE_REASON.PRICE_IMPACT_EXCEEDED);
  }

  return {
    allowed: reasons.length === 0,
    minOut,
    priceImpactBps: impact,
    reasons,
  };
}
