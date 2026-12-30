/**
 * Browser-local consent recording. A stored snapshot is still not live
 * authorization, and a checkbox never becomes a consent record by itself.
 */
import {
  TRADING_TERMS_VERSION,
  identityIsAuthenticated,
  type ConsentSubjectKind,
  type TradingConsentRecord,
} from "./consent";
import { consentRecordingRequiresWallet } from "./wallet-auth";
import { loadConsentStore, serializeConsentSnapshot, type PersistentConsentStore } from "./consent-store";

export const TRADING_CONSENT_STORAGE_KEY = "dexomo.offline.trading-consent.v1";

export type ConsentStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export function readClientConsentStore(storage: ConsentStorage | null): PersistentConsentStore {
  if (!storage) return loadConsentStore(null);
  return loadConsentStore(storage.getItem(TRADING_CONSENT_STORAGE_KEY));
}

export function writeClientConsentStore(storage: ConsentStorage, store: PersistentConsentStore): void {
  storage.setItem(TRADING_CONSENT_STORAGE_KEY, serializeConsentSnapshot(store));
}

export function recordClientTradingConsent(input: {
  storage: ConsentStorage;
  subjectKind: ConsentSubjectKind;
  subjectId: string;
  termsAccepted: boolean;
  lossAcknowledged: boolean;
  now: Date;
  ttlMs?: number;
}): TradingConsentRecord {
  if (!identityIsAuthenticated(input.subjectKind, input.subjectId)) {
    throw new Error("Consent requires an authenticated user or wallet identity.");
  }
  if (input.subjectKind === "wallet" && !consentRecordingRequiresWallet(input.subjectId)) {
    throw new Error("Consent requires an authenticated wallet identity.");
  }
  if (!input.termsAccepted || !input.lossAcknowledged) {
    throw new Error("Trading terms and loss acknowledgement must both be recorded.");
  }
  const store = readClientConsentStore(input.storage);
  const acceptedAt = input.now.toISOString();
  const ttlMs = input.ttlMs ?? 24 * 60 * 60 * 1000;
  const record = store.persist({
    subjectId: input.subjectId.trim(),
    subjectKind: input.subjectKind,
    termsVersion: TRADING_TERMS_VERSION,
    termsAcceptedAt: acceptedAt,
    lossAcknowledgedAt: acceptedAt,
    expiresAt: new Date(input.now.getTime() + ttlMs).toISOString(),
    revokedAt: null,
  });
  writeClientConsentStore(input.storage, store);
  return record;
}
