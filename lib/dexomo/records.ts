/** Shared records for paper trading. Amounts are integer strings, never floats. */

export type TradingExperience = "MANUAL" | "AGENT" | "AUTOPILOT";
export type StrategyRunStatus = "ACTIVE" | "PAUSED" | "STOPPED" | "HALTED" | "EXPIRED";
export type TradeIntentStatus = "SIMULATED" | "REJECTED";
export type TradeSide = "BUY" | "SELL";
export type EligibilityVerdict = "ELIGIBLE" | "INELIGIBLE" | "UNKNOWN" | "STALE";
export type AgentProposalStatus = "PROPOSED" | "APPROVED" | "REJECTED" | "EXPIRED";

export type ProtectiveExit = "HALT_ENTRIES_AND_SIMULATE_FULL_EXIT";

export type RiskPolicy = {
  version: "risk-policy.v1";
  maxSingleBuyBps: number;
  maxExposureBps: number;
  dailyLossHaltBps: number;
  drawdownHaltBps: number;
  slippageBps: number;
  minTradeIntervalSeconds: number;
  authorizationTtlSeconds: number;
  protectiveExit: ProtectiveExit;
  approvedPairIds: string[];
};

export type PoolEvidence = {
  pairId: string | null;
  chainId: number | null;
  poolAddress: string | null;
  status: string | null;
  hidden: boolean | null;
  flagged: boolean | null;
  quoteVerification: string | null;
  quoteStatus: string | null;
  oracleStatus: string | null;
  liquidityUsd: string | null;
  /** When the liquidity figure was observed. Missing on current market payloads. */
  liquidityObservedAt: string | null;
  priceUsd: string | null;
  priceObservedAt: string | null;
  lastTradeAt: string | null;
  fetchedAt: string | null;
  source: string | null;
  baseDecimals: number | null;
  baseSymbol: string | null;
  quoteSymbol: string | null;
  /** Set when the market service could not be read. Never eligible. */
  lookupFailure: string | null;
};

export type EligibilityCheck = {
  code: string;
  class: "pass" | "ineligible" | "unknown" | "stale";
  detail: string;
};

export type EligibilityResult = {
  version: "liquidity-eligibility.v1";
  verdict: EligibilityVerdict;
  reasons: string[];
  checks: EligibilityCheck[];
  price1e18: bigint | null;
  liquidityUsdMicro: bigint | null;
  baseDecimals: number | null;
};

export type ConsentRecord = {
  id: string;
  wallet: string;
  sessionId: string;
  bundleVersion: string;
  documents: { id: string; version: string }[];
  acknowledgements: Record<string, boolean>;
  acceptedAt: string;
};

export type StrategyAuthorizationRecord = {
  id: string;
  wallet: string;
  strategyId: string;
  strategyVersion: number;
  experience: TradingExperience;
  policyVersion: string;
  status: StrategyRunStatus;
  policy: RiskPolicy;
  allocatedUsdMicro: string;
  expiresAt: string;
  consentRecordId: string;
  haltCode: string | null;
  protectiveExitIntentId: string | null;
  pausedAt: string | null;
  stoppedAt: string | null;
  createdAt: string;
  version: number;
};

export type PaperAccountRecord = {
  id: string;
  wallet: string;
  authorizationId: string;
  cashUsdMicro: string;
  allocatedUsdMicro: string;
  highWaterUsdMicro: string;
  dayStartUsdMicro: string;
  dayStartDate: string;
  realizedPnlUsdMicro: string;
  lastEntryAt: string | null;
  version: number;
  createdAt: string;
};

export type PaperPositionRecord = {
  id: string;
  accountId: string;
  pairId: string;
  quantityRaw: string;
  costUsdMicro: string;
  markPrice1e18: string;
  baseDecimals: number;
};

export type TradeIntentRecord = {
  id: string;
  wallet: string;
  idempotencyKey: string;
  authorizationId: string | null;
  experience: TradingExperience;
  strategyId: string | null;
  strategyVersion: number | null;
  pairId: string;
  side: TradeSide;
  status: TradeIntentStatus;
  settlementKind: "PAPER_SIMULATION";
  executionRequested: "paper" | "live";
  notionalUsdMicro: string | null;
  quantityRaw: string | null;
  amountOutRaw: string | null;
  proceedsUsdMicro: string | null;
  rejectionCode: string | null;
  rejectionReason: string | null;
  eligibilityVersion: string | null;
  eligibilityVerdict: EligibilityVerdict | null;
  eligibilityReasons: string[];
  simulatedFillRef: string | null;
  createdAt: string;
};

export type ActivityRecord = {
  id: string;
  wallet: string;
  authorizationId: string | null;
  intentId: string | null;
  kind: string;
  message: string;
  createdAt: string;
};

export type AgentProposalRecord = {
  id: string;
  wallet: string;
  authorizationId: string;
  pairId: string;
  side: TradeSide;
  notionalUsdMicro: string | null;
  quantityRaw: string | null;
  fullPosition: boolean;
  rationale: string;
  eligibilityVerdict: EligibilityVerdict;
  eligibilityReasons: string[];
  status: AgentProposalStatus;
  expiresAt: string;
  intentId: string | null;
  createdAt: string;
};

export type SessionRecord = {
  id: string;
  wallet: string;
  expiresAt: string;
  createdAt: string;
  userAgent: string | null;
  ip: string | null;
};

export type NonceRecord = {
  nonce: string;
  wallet: string | null;
  expiresAt: string;
};

export type EngineResult<T> =
  | ({ ok: true; duplicate?: boolean } & T)
  | { ok: false; code: string; message: string; intent?: TradeIntentRecord; duplicate?: boolean };
