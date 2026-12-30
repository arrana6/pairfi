/**
 * Versioned financial-loss disclosures. Acceptance of terms is incomplete
 * unless the current loss warning has also been acknowledged.
 */
import { TRADING_TERMS, TRADING_TERMS_VERSION } from "./consent";

export const TRADING_LOSS_DISCLOSURE = {
  version: TRADING_TERMS_VERSION,
  title: "Trading can result in partial or total loss of money.",
  body: "DEXOMO trading can lose some or all of the funds involved. Prices can move quickly, liquidity can disappear, and a submitted trade may execute at a worse price than quoted. Past market data is not a guarantee of future results.",
  acknowledgement: TRADING_TERMS.lossAcknowledgement,
} as const;

export const TRADING_DISCLOSURES = {
  termsVersion: TRADING_TERMS_VERSION,
  termsAcceptance: TRADING_TERMS.acceptance,
  loss: TRADING_LOSS_DISCLOSURE,
} as const;

export function currentTradingDisclosures(version = TRADING_TERMS_VERSION) {
  return {
    ...TRADING_DISCLOSURES,
    current: version === TRADING_TERMS_VERSION,
    termsVersion: version,
  };
}
