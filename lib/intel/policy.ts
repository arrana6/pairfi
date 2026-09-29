import { getAddress } from "viem";
import { FORBIDDEN_INTEL_FIELDS, FORBIDDEN_INTEL_PHRASES } from "./constants";

function walkKeys(value: unknown, keys: string[] = []): string[] {
  if (value == null) return keys;
  if (Array.isArray(value)) {
    for (const item of value) walkKeys(item, keys);
    return keys;
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      keys.push(k);
      walkKeys(v, keys);
    }
  }
  return keys;
}

function walkStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) walkStrings(item, out);
    return out;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) walkStrings(item, out);
  }
  return out;
}

export function forbiddenFieldHits(value: unknown): string[] {
  const keys = new Set(walkKeys(value));
  return FORBIDDEN_INTEL_FIELDS.filter((field) => keys.has(field));
}

export function forbiddenPhraseHits(value: unknown): string[] {
  const texts = walkStrings(value).map((s) => s.toLowerCase());
  return FORBIDDEN_INTEL_PHRASES.filter((phrase) => texts.some((t) => t.includes(phrase)));
}

export function assertNoInvestmentAdvice(value: unknown): void {
  const fields = forbiddenFieldHits(value);
  if (fields.length) {
    throw new Error(`DYOR payload contains forbidden investment fields: ${fields.join(", ")}`);
  }
  const phrases = forbiddenPhraseHits(value);
  if (phrases.length) {
    throw new Error(`DYOR payload contains forbidden recommendation language: ${phrases.join(", ")}`);
  }
}

export function walletLabel(address: string): string {
  return `wallet ${normalizeAddr(address)}`;
}

export function normalizeAddr(address: string): string {
  const v = address.trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(v)) {
    try {
      return getAddress(v);
    } catch {
      return v.toLowerCase();
    }
  }
  return v.toLowerCase();
}
