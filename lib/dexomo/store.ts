import type {
  ActivityRecord,
  AgentProposalRecord,
  ConsentRecord,
  NonceRecord,
  PaperAccountRecord,
  PaperPositionRecord,
  SessionRecord,
  StrategyAuthorizationRecord,
  TradeIntentRecord,
} from "@/lib/dexomo/records";

export type SimulationCommit = {
  intent: TradeIntentRecord;
  extraIntents: TradeIntentRecord[];
  account: PaperAccountRecord | null;
  positions: PaperPositionRecord[];
  authorization: StrategyAuthorizationRecord | null;
  activity: ActivityRecord[];
  proposal: AgentProposalRecord | null;
};

export type CommitResult =
  | { applied: true; intent: TradeIntentRecord }
  | { applied: false; conflict: false; intent: TradeIntentRecord }
  | { applied: false; conflict: true };

export interface TradingStore {
  getConsent(wallet: string): Promise<ConsentRecord | null>;
  saveConsent(record: ConsentRecord): Promise<void>;
  appendActivity(record: ActivityRecord): Promise<void>;
  getAuthorization(id: string): Promise<StrategyAuthorizationRecord | null>;
  listAuthorizations(wallet: string): Promise<StrategyAuthorizationRecord[]>;
  insertAuthorization(auth: StrategyAuthorizationRecord, account: PaperAccountRecord): Promise<void>;
  replaceAuthorization(next: StrategyAuthorizationRecord): Promise<"ok" | "conflict" | "missing">;
  getAccount(authorizationId: string): Promise<PaperAccountRecord | null>;
  listPositions(accountId: string): Promise<PaperPositionRecord[]>;
  findIntent(wallet: string, idempotencyKey: string): Promise<TradeIntentRecord | null>;
  listIntents(wallet: string): Promise<TradeIntentRecord[]>;
  listActivity(wallet: string): Promise<ActivityRecord[]>;
  getProposal(id: string): Promise<AgentProposalRecord | null>;
  listProposals(wallet: string): Promise<AgentProposalRecord[]>;
  insertProposal(record: AgentProposalRecord): Promise<void>;
  replaceProposal(record: AgentProposalRecord): Promise<void>;
  commitSimulation(input: SimulationCommit): Promise<CommitResult>;
  saveSession(record: SessionRecord): Promise<void>;
  getSession(id: string): Promise<SessionRecord | null>;
  saveNonce(record: NonceRecord): Promise<void>;
  consumeNonce(nonce: string, wallet: string, now: Date): Promise<boolean>;
}
