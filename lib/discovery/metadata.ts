import { hexToString, isHex } from "viem";
import { DISCOVERY_MAX_DECIMALS, DISCOVERY_METADATA_MAX_CHARS, METADATA_STATUS } from "./constants";
import type { ResolvedTokenMetadata, TokenMetadataInput } from "./types";

const CONTROL = /[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g;
const HTMLISH = /[<>]/g;
const SCRIPTISH = /script|javascript:|data:text\/html|onerror\s*=|onload\s*=/gi;

function asUtf8(raw: string): string {
  try {
    return Buffer.from(raw, "utf8").toString("utf8");
  } catch {
    return raw;
  }
}

function stripUnsafe(raw: string): string {
  return asUtf8(raw)
    .replace(CONTROL, "")
    .replace(HTMLISH, "")
    .replace(SCRIPTISH, "")
    .replace(/\s+/g, " ")
    .trim();
}

function fromBytes32(value: string): string | null {
  if (!isHex(value) || value.length !== 66) return null;
  try {
    const decoded = hexToString(value, { size: 32 }).replace(/\u0000/g, "").trim();
    return decoded || null;
  } catch {
    return null;
  }
}

export function sanitizeTokenString(raw: unknown, max = DISCOVERY_METADATA_MAX_CHARS): string | null {
  if (raw == null) return null;
  let text: string | null = null;
  if (typeof raw === "string") {
    text = fromBytes32(raw) ?? raw;
  } else if (typeof raw === "number" || typeof raw === "bigint") {
    text = String(raw);
  } else if (typeof raw === "object") {
    try {
      text = String(raw);
    } catch {
      return null;
    }
  }
  if (text == null) return null;
  const cleaned = stripUnsafe(text);
  if (!cleaned) return null;
  if (cleaned.length > max) return cleaned.slice(0, max);
  return cleaned;
}

export function sanitizeDecimals(raw: unknown): number | null {
  let n: number | null = null;
  if (typeof raw === "number") n = raw;
  else if (typeof raw === "bigint") {
    if (raw < 0n || raw > BigInt(DISCOVERY_MAX_DECIMALS)) return null;
    n = Number(raw);
  } else if (typeof raw === "string" && /^-?\d+$/.test(raw.trim())) n = Number(raw.trim());
  if (n == null || !Number.isInteger(n) || n < 0 || n > DISCOVERY_MAX_DECIMALS) return null;
  return n;
}

export function sanitizeTotalSupply(raw: unknown): string | null {
  try {
    if (typeof raw === "bigint") return raw < 0n ? null : raw.toString();
    if (typeof raw === "number") {
      if (!Number.isFinite(raw) || raw < 0 || !Number.isInteger(raw)) return null;
      return String(raw);
    }
    if (typeof raw === "string") {
      const s = raw.trim();
      if (!/^\d+$/.test(s)) return null;
      return BigInt(s).toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function resolveTokenMetadata(input: TokenMetadataInput): ResolvedTokenMetadata {
  const errors: string[] = [];
  let unsafe = false;
  const nameRaw = input.name;
  const symbolRaw = input.symbol;
  if (typeof nameRaw === "string" && (HTMLISH.test(nameRaw) || SCRIPTISH.test(nameRaw))) unsafe = true;
  if (typeof symbolRaw === "string" && (HTMLISH.test(symbolRaw) || SCRIPTISH.test(symbolRaw))) unsafe = true;
  HTMLISH.lastIndex = 0;
  SCRIPTISH.lastIndex = 0;

  const name = sanitizeTokenString(nameRaw);
  const symbol = sanitizeTokenString(symbolRaw);
  const decimals = sanitizeDecimals(input.decimals);
  const totalSupply = sanitizeTotalSupply(input.totalSupply);

  if (nameRaw != null && name == null) errors.push("name");
  if (symbolRaw != null && symbol == null) errors.push("symbol");
  if (input.decimals != null && decimals == null) errors.push("decimals");
  if (input.totalSupply != null && totalSupply == null) errors.push("totalSupply");

  if (unsafe && !name && !symbol) {
    return {
      name: null,
      symbol: null,
      decimals,
      totalSupply,
      status: METADATA_STATUS.UNSAFE,
      error: "rejected_untrusted_metadata",
    };
  }

  if (!name && !symbol && decimals == null && totalSupply == null) {
    return {
      name: null,
      symbol: null,
      decimals: null,
      totalSupply: null,
      status: METADATA_STATUS.FAILED,
      error: errors.length ? `unreadable:${errors.join(",")}` : "empty",
    };
  }

  const complete = Boolean(name && symbol && decimals != null);
  return {
    name,
    symbol,
    decimals,
    totalSupply,
    status: complete ? METADATA_STATUS.RESOLVED : METADATA_STATUS.PARTIAL,
    error: errors.length ? `partial:${errors.join(",")}` : null,
  };
}

export function displaySymbol(asset: { symbol: string | null; normalizedAddress: string; metadataStatus?: string }): string {
  return (asset.metadataStatus !== "FAILED" && asset.metadataStatus !== "UNSAFE" ? asset.symbol : null) || `${asset.normalizedAddress.slice(0, 6)}…${asset.normalizedAddress.slice(-4)}`;
}

export function displayName(asset: { name: string | null; symbol: string | null; normalizedAddress: string; metadataStatus?: string }): string {
  return asset.name || displaySymbol(asset);
}
