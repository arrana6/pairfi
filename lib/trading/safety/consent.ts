/**
 * Versioned trading consent. A checkbox in the browser is not a record and
 * cannot authorize execution. Validation is pure and does not write a schema.
 */

export const TRADING_TERMS_VERSION = "2026-12-18.trading-safety.1";

export const TRADING_TERMS = {
  version: TRADING_TERMS_VERSION,
  acceptance: "I accept the current DEXOMO trading terms.",
  lossAcknowledgement:
    "I acknowledge that trading can result in partial or total loss of money.",
} as const;

export const CONSENT_REASON = {
  CONSENT_MISSING: "CONSENT_MISSING",
  IDENTITY_MISSING: "IDENTITY_MISSING",
  TERMS_NOT_ACCEPTED: "TERMS_NOT_ACCEPTED",
  LOSS_ACKNOWLEDGEMENT_MISSING: "LOSS_ACKNOWLEDGEMENT_MISSING",
  CONSENT_EXPIRED: "CONSENT_EXPIRED",
  CONSENT_REVOKED: "CONSENT_REVOKED",
  TERMS_OUTDATED: "TERMS_OUTDATED",
  CLIENT_CHECKBOX_NOT_AUTHORIZATION: "CLIENT_CHECKBOX_NOT_AUTHORIZATION",
} as const;

export type ConsentReasonCode = (typeof CONSENT_REASON)[keyof typeof CONSENT_REASON];

export type ConsentReason = {
  code: ConsentReasonCode;
  message: string;
};

export type ConsentSubjectKind = "user" | "wallet";

/** Recorded acceptance for an authenticated user id or wallet address. */
export type TradingConsentRecord = {
  subjectId: string;
  subjectKind: ConsentSubjectKind;
  termsVersion: string;
  termsAcceptedAt: string | null;
  lossAcknowledgedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
};

/** UI state. Never persisted as consent and never sufficient for execution. */
export type ClientConsentCheckbox = {
  termsChecked?: boolean;
  lossChecked?: boolean;
};

export type ConsentDecision = {
  accepted: boolean;
  termsVersion: string;
  reasons: ConsentReason[];
};

const REASON_MESSAGE: Record<ConsentReasonCode, string> = {
  CONSENT_MISSING: "Trading terms have not been accepted for this account.",
  IDENTITY_MISSING: "Consent must be recorded for an authenticated user or wallet.",
  TERMS_NOT_ACCEPTED: "The current trading terms have not been explicitly accepted.",
  LOSS_ACKNOWLEDGEMENT_MISSING: "Financial loss, including total loss, has not been acknowledged.",
  CONSENT_EXPIRED: "Trading consent has expired.",
  CONSENT_REVOKED: "Trading consent has been revoked.",
  TERMS_OUTDATED: "Trading terms have changed and must be accepted again.",
  CLIENT_CHECKBOX_NOT_AUTHORIZATION: "A checkbox on the page does not authorize trading.",
};

const WALLET_ID = /^0x[0-9a-fA-F]{40}$/;

function reason(code: ConsentReasonCode): ConsentReason {
  return { code, message: REASON_MESSAGE[code] };
}

function push(reasons: ConsentReason[], code: ConsentReasonCode) {
  if (!reasons.some((item) => item.code === code)) reasons.push(reason(code));
}

function parseInstant(value: string | null): Date | null {
  if (value == null || value.trim() === "") return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  return new Date(time);
}

export function identityIsAuthenticated(subjectKind: string, subjectId: string): boolean {
  const id = subjectId.trim();
  if (!id || id.toLowerCase() === "anonymous") return false;
  if (subjectKind === "wallet") return WALLET_ID.test(id);
  if (subjectKind === "user") return id.length <= 128 && !/\s/.test(id);
  return false;
}

/**
 * Checkbox state is discarded. Callers must load a stored consent record.
 */
export function consentFromCheckbox(_claim: ClientConsentCheckbox | null | undefined): null {
  return null;
}

export function validateTradingConsent(
  record: TradingConsentRecord | null,
  now: Date,
  currentVersion = TRADING_TERMS_VERSION,
): ConsentDecision {
  const reasons: ConsentReason[] = [];
  if (!record) {
    push(reasons, CONSENT_REASON.CONSENT_MISSING);
    return { accepted: false, termsVersion: currentVersion, reasons };
  }

  if (!identityIsAuthenticated(record.subjectKind, record.subjectId)) {
    push(reasons, CONSENT_REASON.IDENTITY_MISSING);
  }

  if (record.termsVersion !== currentVersion) {
    push(reasons, CONSENT_REASON.TERMS_OUTDATED);
  }

  const acceptedAt = parseInstant(record.termsAcceptedAt);
  if (!acceptedAt || acceptedAt.getTime() > now.getTime()) {
    push(reasons, CONSENT_REASON.TERMS_NOT_ACCEPTED);
  }

  const lossAt = parseInstant(record.lossAcknowledgedAt);
  if (!lossAt || lossAt.getTime() > now.getTime()) {
    push(reasons, CONSENT_REASON.LOSS_ACKNOWLEDGEMENT_MISSING);
  }

  const expiresAt = parseInstant(record.expiresAt);
  if (record.expiresAt != null && record.expiresAt.trim() !== "" && !expiresAt) {
    push(reasons, CONSENT_REASON.CONSENT_EXPIRED);
  } else if (expiresAt && expiresAt.getTime() <= now.getTime()) {
    push(reasons, CONSENT_REASON.CONSENT_EXPIRED);
  }

  const revokedAt = parseInstant(record.revokedAt);
  if (record.revokedAt != null && record.revokedAt.trim() !== "" && (!revokedAt || revokedAt.getTime() <= now.getTime())) {
    push(reasons, CONSENT_REASON.CONSENT_REVOKED);
  }

  return { accepted: reasons.length === 0, termsVersion: currentVersion, reasons };
}

/**
 * In-memory ledger for tests and local simulation. Not a production store
 * and not a database migration.
 */
export class ConsentLedger {
  private readonly records = new Map<string, TradingConsentRecord>();

  private key(subjectKind: ConsentSubjectKind, subjectId: string): string {
    return `${subjectKind}:${subjectId.toLowerCase()}`;
  }

  record(entry: TradingConsentRecord): TradingConsentRecord {
    if (!identityIsAuthenticated(entry.subjectKind, entry.subjectId)) {
      throw new Error("Consent requires an authenticated user or wallet identity.");
    }
    const stored = { ...entry, subjectId: entry.subjectId.trim() };
    this.records.set(this.key(stored.subjectKind, stored.subjectId), stored);
    return stored;
  }

  read(subjectKind: ConsentSubjectKind, subjectId: string): TradingConsentRecord | null {
    return this.records.get(this.key(subjectKind, subjectId)) ?? null;
  }

  revoke(subjectKind: ConsentSubjectKind, subjectId: string, revokedAt: string): TradingConsentRecord | null {
    const current = this.read(subjectKind, subjectId);
    if (!current) return null;
    const next = { ...current, revokedAt };
    this.records.set(this.key(subjectKind, subjectId), next);
    return next;
  }

  validate(subjectKind: ConsentSubjectKind, subjectId: string, now: Date, currentVersion?: string): ConsentDecision {
    return validateTradingConsent(this.read(subjectKind, subjectId), now, currentVersion);
  }

  list(): TradingConsentRecord[] {
    return [...this.records.values()].map((record) => ({ ...record }));
  }

  clear(): void {
    this.records.clear();
  }
}
