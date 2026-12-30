/**
 * Offline consent persistence. This is not a production database and does not
 * migrate schema. Snapshots exist so tests and local simulation can reload
 * recorded acceptance without treating a browser checkbox as consent.
 */
import {
  ConsentLedger,
  identityIsAuthenticated,
  validateTradingConsent,
  type ConsentDecision,
  type ConsentSubjectKind,
  type TradingConsentRecord,
} from "./consent";

export type ConsentSnapshot = {
  kind: "offline-trading-consent-snapshot";
  revision: number;
  records: TradingConsentRecord[];
};

export class PersistentConsentStore {
  private readonly ledger = new ConsentLedger();
  private revision = 0;

  persist(entry: TradingConsentRecord): TradingConsentRecord {
    const stored = this.ledger.record(entry);
    this.revision += 1;
    return stored;
  }

  read(subjectKind: ConsentSubjectKind, subjectId: string): TradingConsentRecord | null {
    return this.ledger.read(subjectKind, subjectId);
  }

  persistRevocation(subjectKind: ConsentSubjectKind, subjectId: string, revokedAt: string): TradingConsentRecord | null {
    const next = this.ledger.revoke(subjectKind, subjectId, revokedAt);
    if (!next) return null;
    this.revision += 1;
    return next;
  }

  validate(subjectKind: ConsentSubjectKind, subjectId: string, now: Date, currentVersion?: string): ConsentDecision {
    return validateTradingConsent(this.read(subjectKind, subjectId), now, currentVersion);
  }

  currentRevision(): number {
    return this.revision;
  }

  snapshot(): ConsentSnapshot {
    return {
      kind: "offline-trading-consent-snapshot",
      revision: this.revision,
      records: this.ledger.list(),
    };
  }

  restore(snapshot: ConsentSnapshot | null): void {
    if (!snapshot || snapshot.kind !== "offline-trading-consent-snapshot" || !Number.isInteger(snapshot.revision)) {
      throw new Error("Consent snapshot is missing or not an offline trading snapshot.");
    }
    if (snapshot.revision < this.revision) {
      throw new Error("Consent snapshot is older than the current offline ledger.");
    }
    this.ledger.clear();
    for (const record of snapshot.records) {
      this.ledger.record(record);
    }
    this.revision = snapshot.revision;
  }
}

export function serializeConsentSnapshot(store: PersistentConsentStore): string {
  return JSON.stringify(store.snapshot());
}

export function parseConsentSnapshot(raw: string): ConsentSnapshot {
  const parsed = JSON.parse(raw) as ConsentSnapshot;
  if (
    !parsed ||
    parsed.kind !== "offline-trading-consent-snapshot" ||
    !Number.isInteger(parsed.revision) ||
    !Array.isArray(parsed.records)
  ) {
    throw new Error("Consent snapshot is not a valid offline trading snapshot.");
  }
  for (const record of parsed.records) {
    if (!identityIsAuthenticated(record.subjectKind, record.subjectId)) {
      throw new Error("Consent snapshot contains an unauthenticated identity.");
    }
  }
  return parsed;
}

export function loadConsentStore(raw: string | null): PersistentConsentStore {
  const store = new PersistentConsentStore();
  if (raw == null || raw.trim() === "") return store;
  store.restore(parseConsentSnapshot(raw));
  return store;
}
