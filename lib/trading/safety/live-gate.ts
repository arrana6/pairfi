/**
 * Global live-trading gate for DEXOMO.
 *
 * This is a source constant, not an environment variable and not a caller
 * argument. It is separate from discovery writer activation flags, which this
 * module does not read or change. Nothing in this package can turn it on.
 */

export const LIVE_TRADING_ENABLED = false;

export class LiveTradingDisabledError extends Error {
  readonly code = "LIVE_TRADING_DISABLED" as const;

  constructor(message = "Live trading is disabled. No transaction, signature, or fund transfer will be created.") {
    super(message);
    this.name = "LiveTradingDisabledError";
  }
}

export type LiveTradingStatus = {
  liveTradingEnabled: false;
  execution: "refused";
};

/** Status for API and UI. Always refused. */
export function liveTradingStatus(): LiveTradingStatus {
  return { liveTradingEnabled: false, execution: "refused" };
}

/**
 * Refuse any live send, sign, or transfer. The argument is ignored so a
 * bypass payload cannot change the outcome.
 */
export function refuseLiveTransaction(_request?: unknown): never {
  if (LIVE_TRADING_ENABLED !== false) {
    throw new LiveTradingDisabledError("Live trading activation is not permitted by this module.");
  }
  throw new LiveTradingDisabledError();
}
