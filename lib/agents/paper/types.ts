export type RiskPolicy = {
  version: "risk-policy.v1";
  maxSingleBuyBps: number;
  maxPoolExposureBps: number;
  maxTokenExposureBps: number;
  dailyLossHaltBps: number;
  drawdownHaltBps: number;
  slippageBps: number;
  minTradeIntervalSeconds: number;
  authorizationTtlSeconds: number;
  approvedPoolIds: string[];
  approvedTokenAddresses: string[];
};

export type PaperAuthorization = {
  id: string;
  ownerId: string;
  slug: "trade-copilot" | "autonomous-trader";
  strategyVersion: number;
  policyVersion: string;
  version: number;
  status: "ACTIVE" | "PAUSED" | "STOPPED" | "HALTED" | "EXPIRED" | "SUPERSEDED";
  policy: RiskPolicy;
  allocatedUsdMicro: string;
  expiresAt: string;
  consentId: string;
  haltCode: string | null;
  createdAt: string;
};

export type PaperAccount = {
  id: string;
  ownerId: string;
  authorizationId: string;
  cashUsdMicro: string;
  allocatedUsdMicro: string;
  highWaterUsdMicro: string;
  dayStartUsdMicro: string;
  dayStartDate: string;
  realizedPnlUsdMicro: string;
  lastEntryAt: string | null;
  version: number;
};

export type PaperPosition = {
  id: string;
  accountId: string;
  tokenAddress: string;
  poolId: string;
  quantityRaw: string;
  costUsdMicro: string;
  markPrice1e18: string;
  baseDecimals: number;
};

export type PaperIntent = {
  id: string;
  ownerId: string;
  idempotencyKey: string;
  authorizationId: string | null;
  slug: string;
  poolId: string;
  tokenAddress: string;
  side: "BUY" | "SELL";
  status: "SIMULATED" | "REJECTED";
  settlementKind: "PAPER_SIMULATION";
  executionRequested: "paper" | "live";
  notionalUsdMicro: string | null;
  amountOutRaw: string | null;
  rejectionCode: string | null;
  rejectionReason: string | null;
  eligibilityVerdict: string | null;
  eligibilityReasons: string[];
  simulatedFillRef: string | null;
  createdAt: string;
};

export type PaperProposal = {
  id: string;
  ownerId: string;
  poolId: string;
  tokenAddress: string;
  side: "BUY";
  notionalUsdMicro: string;
  rationale: string;
  status: "PROPOSED" | "SIMULATED" | "REJECTED" | "EXPIRED";
  expiresAt: string;
  intentId: string | null;
};

export type EngineResult<T> = { ok: true; duplicate?: boolean } & T | { ok: false; code: string; message: string; intent?: PaperIntent; duplicate?: boolean };
