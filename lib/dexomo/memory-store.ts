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
import type { CommitResult, SimulationCommit, TradingStore } from "@/lib/dexomo/store";

function copy<T>(value: T): T {
  return structuredClone(value);
}

export class MemoryTradingStore implements TradingStore {
  consents: ConsentRecord[] = [];
  activity: ActivityRecord[] = [];
  authorizations = new Map<string, StrategyAuthorizationRecord>();
  accounts = new Map<string, PaperAccountRecord>();
  positions = new Map<string, PaperPositionRecord>();
  intents = new Map<string, TradeIntentRecord>();
  proposals = new Map<string, AgentProposalRecord>();
  sessions = new Map<string, SessionRecord>();
  nonces = new Map<string, NonceRecord>();

  async getConsent(wallet: string): Promise<ConsentRecord | null> {
    const rows = this.consents.filter((row) => row.wallet === wallet).sort((a, b) => (a.acceptedAt < b.acceptedAt ? 1 : -1));
    return rows[0] ? copy(rows[0]) : null;
  }

  async saveConsent(record: ConsentRecord): Promise<void> {
    this.consents.push(copy(record));
  }

  async appendActivity(record: ActivityRecord): Promise<void> {
    this.activity.push(copy(record));
  }

  async getAuthorization(id: string): Promise<StrategyAuthorizationRecord | null> {
    const row = this.authorizations.get(id);
    return row ? copy(row) : null;
  }

  async listAuthorizations(wallet: string): Promise<StrategyAuthorizationRecord[]> {
    return [...this.authorizations.values()].filter((row) => row.wallet === wallet).map(copy);
  }

  async insertAuthorization(auth: StrategyAuthorizationRecord, account: PaperAccountRecord): Promise<void> {
    if (this.authorizations.has(auth.id)) throw new Error("Authorization id already exists");
    this.authorizations.set(auth.id, copy(auth));
    this.accounts.set(account.authorizationId, copy(account));
  }

  async replaceAuthorization(next: StrategyAuthorizationRecord): Promise<"ok" | "conflict" | "missing"> {
    const current = this.authorizations.get(next.id);
    if (!current) return "missing";
    if (current.version !== next.version - 1) return "conflict";
    this.authorizations.set(next.id, copy(next));
    return "ok";
  }

  async getAccount(authorizationId: string): Promise<PaperAccountRecord | null> {
    const row = this.accounts.get(authorizationId);
    return row ? copy(row) : null;
  }

  async listPositions(accountId: string): Promise<PaperPositionRecord[]> {
    return [...this.positions.values()].filter((row) => row.accountId === accountId).map(copy);
  }

  async findIntent(wallet: string, idempotencyKey: string): Promise<TradeIntentRecord | null> {
    const row = this.intents.get(`${wallet}:${idempotencyKey}`);
    return row ? copy(row) : null;
  }

  async listIntents(wallet: string): Promise<TradeIntentRecord[]> {
    return [...this.intents.values()].filter((row) => row.wallet === wallet).map(copy);
  }

  async listActivity(wallet: string): Promise<ActivityRecord[]> {
    return this.activity.filter((row) => row.wallet === wallet).map(copy);
  }

  async getProposal(id: string): Promise<AgentProposalRecord | null> {
    const row = this.proposals.get(id);
    return row ? copy(row) : null;
  }

  async listProposals(wallet: string): Promise<AgentProposalRecord[]> {
    return [...this.proposals.values()].filter((row) => row.wallet === wallet).map(copy);
  }

  async insertProposal(record: AgentProposalRecord): Promise<void> {
    if (this.proposals.has(record.id)) throw new Error("Proposal id already exists");
    this.proposals.set(record.id, copy(record));
  }

  async replaceProposal(record: AgentProposalRecord): Promise<void> {
    this.proposals.set(record.id, copy(record));
  }

  async commitSimulation(input: SimulationCommit): Promise<CommitResult> {
    const key = `${input.intent.wallet}:${input.intent.idempotencyKey}`;
    const existing = this.intents.get(key);
    if (existing) return { applied: false, conflict: false, intent: copy(existing) };
    for (const extra of input.extraIntents) {
      if (this.intents.has(`${extra.wallet}:${extra.idempotencyKey}`)) return { applied: false, conflict: true };
    }
    if (input.account) {
      const current = this.accounts.get(input.account.authorizationId);
      if (!current || current.version !== input.account.version - 1) return { applied: false, conflict: true };
    }
    if (input.authorization) {
      const current = this.authorizations.get(input.authorization.id);
      if (!current || current.version !== input.authorization.version - 1) return { applied: false, conflict: true };
    }
    this.intents.set(key, copy(input.intent));
    for (const extra of input.extraIntents) this.intents.set(`${extra.wallet}:${extra.idempotencyKey}`, copy(extra));
    if (input.account) this.accounts.set(input.account.authorizationId, copy(input.account));
    for (const position of input.positions) this.positions.set(`${position.accountId}:${position.pairId}`, copy(position));
    if (input.authorization) this.authorizations.set(input.authorization.id, copy(input.authorization));
    for (const event of input.activity) this.activity.push(copy(event));
    if (input.proposal) this.proposals.set(input.proposal.id, copy(input.proposal));
    return { applied: true, intent: copy(input.intent) };
  }

  async saveSession(record: SessionRecord): Promise<void> {
    this.sessions.set(record.id, copy(record));
  }

  async getSession(id: string): Promise<SessionRecord | null> {
    const row = this.sessions.get(id);
    return row ? copy(row) : null;
  }

  async saveNonce(record: NonceRecord): Promise<void> {
    this.nonces.set(record.nonce, copy(record));
  }

  async consumeNonce(nonce: string, wallet: string, now: Date): Promise<boolean> {
    const row = this.nonces.get(nonce);
    if (!row || row.wallet || Date.parse(row.expiresAt) <= now.getTime()) return false;
    row.wallet = wallet;
    return true;
  }
}

const globalStore = globalThis as unknown as { dexomoMemory?: MemoryTradingStore };

export function getMemoryStore(): MemoryTradingStore {
  if (!globalStore.dexomoMemory) globalStore.dexomoMemory = new MemoryTradingStore();
  return globalStore.dexomoMemory;
}
