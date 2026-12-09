import type { PaperStore } from "@/lib/agents/paper/engine";
import type { PaperAccount, PaperAuthorization, PaperIntent, PaperPosition, PaperProposal } from "@/lib/agents/paper/types";

/**
 * In-process store. Mutating engine calls run inside transaction(), which queues
 * work so overlapping calls cannot both debit the same balance. This is not a
 * database lock. See docs/agents/paper-trading-concurrency.md.
 */
export class MemoryPaperStore implements PaperStore {
  consents: { id: string; ownerId: string; bundleVersion: string }[] = [];
  authorizations = new Map<string, PaperAuthorization>();
  accounts = new Map<string, PaperAccount>();
  positions = new Map<string, PaperPosition>();
  intents = new Map<string, PaperIntent>();
  proposals = new Map<string, PaperProposal>();
  private tail: Promise<void> = Promise.resolve();

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release: () => void = () => undefined;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  async getConsent(ownerId: string) {
    return this.consents.filter((row) => row.ownerId === ownerId).at(-1) ?? null;
  }
  async saveConsent(row: { id: string; ownerId: string; bundleVersion: string }) {
    this.consents.push(row);
  }
  async listAuthorizations(ownerId: string) {
    return [...this.authorizations.values()].filter((row) => row.ownerId === ownerId);
  }
  async getAuthorization(id: string) {
    return this.authorizations.get(id) ?? null;
  }
  async insertAuthorization(row: PaperAuthorization, account: PaperAccount) {
    if (BigInt(account.cashUsdMicro) < 0n) throw new Error("Paper cash cannot be negative.");
    this.authorizations.set(row.id, row);
    this.accounts.set(row.id, account);
  }
  async replaceAuthorization(row: PaperAuthorization, expectedStatus?: PaperAuthorization["status"]) {
    const current = this.authorizations.get(row.id);
    if (!current) return "conflict" as const;
    if (expectedStatus && current.status !== expectedStatus) return "conflict" as const;
    this.authorizations.set(row.id, row);
    return "ok" as const;
  }
  async getAccount(authorizationId: string) {
    return this.accounts.get(authorizationId) ?? null;
  }
  async saveAccount(row: PaperAccount) {
    if (BigInt(row.cashUsdMicro) < 0n) return "conflict" as const;
    const current = this.accounts.get(row.authorizationId);
    if (!current || current.version !== row.version - 1) return "conflict" as const;
    this.accounts.set(row.authorizationId, row);
    return "ok" as const;
  }
  async listPositions(accountId: string) {
    return [...this.positions.values()].filter((row) => row.accountId === accountId);
  }
  async savePosition(row: PaperPosition) {
    this.positions.set(`${row.accountId}:${row.poolId}`, row);
  }
  async findIntent(ownerId: string, key: string) {
    return this.intents.get(`${ownerId}:${key}`) ?? null;
  }
  async insertIntent(row: PaperIntent) {
    const key = `${row.ownerId}:${row.idempotencyKey}`;
    if (this.intents.has(key)) return "duplicate" as const;
    this.intents.set(key, row);
    return "inserted" as const;
  }
  async getProposal(id: string) {
    return this.proposals.get(id) ?? null;
  }
  async insertProposal(row: PaperProposal) {
    this.proposals.set(row.id, row);
  }
  async saveProposal(row: PaperProposal) {
    this.proposals.set(row.id, row);
  }
}
