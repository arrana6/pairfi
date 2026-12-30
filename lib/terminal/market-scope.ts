import { INTEL_WINDOWS, type IntelWindowId } from "@/lib/intel/constants";

/**
 * Market attachment stored in the existing instructions field.
 * The line avoids words the strategy compiler treats as signals.
 * Window is part of the attachment so execution can select that measurement window.
 */

const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const SCOPE_WINDOWS = ["5m", "15m", "1h", "6h", "24h"] as const;
const WINDOW_LINE =
  /^Attached market: chain (\d+); asset (0x[a-fA-F0-9]{40}); venue ([^;]+); market ([^;]+); pair ([^;]+); window ([^;]+); open (\S+)\.$/;
const LEGACY_LINE =
  /^Attached market: chain (\d+); asset (0x[a-fA-F0-9]{40}); venue ([^;]+); market ([^;]+); pair ([^;]+); open (\S+)\.$/;

export type ScopeWindow = (typeof SCOPE_WINDOWS)[number];

export type MarketScope = {
  chainId: number;
  asset: string;
  venueId: string;
  poolId: string;
  pairLabel: string;
  href: string;
  window: ScopeWindow;
  research?: { marketKey: string; baseToken: string; quoteToken: string; assetSide: "base" | "quote"; window: IntelWindowId };
};

export type AttachedScope = {
  present: boolean;
  scope: MarketScope | null;
};

export function isScopeWindow(value: string): value is ScopeWindow {
  return (SCOPE_WINDOWS as readonly string[]).includes(value);
}

export function isAssetAddress(value: string | null | undefined): value is string {
  return typeof value === "string" && ADDRESS.test(value);
}

export function marketScope(input: {
  chainId: number;
  asset: string;
  venueId: string;
  poolId: string;
  pairLabel: string;
  href: string;
  window?: ScopeWindow | null;
}): MarketScope | null {
  if (!Number.isInteger(input.chainId) || input.chainId <= 0) return null;
  if (!isAssetAddress(input.asset)) return null;
  const venueId = cleanToken(input.venueId);
  const poolId = cleanToken(input.poolId);
  const pairLabel = cleanLabel(input.pairLabel);
  const href = cleanToken(input.href);
  const window = input.window ?? "24h";
  if (!venueId || !poolId || !pairLabel || !href.startsWith("/") || !isScopeWindow(window)) return null;
  return {
    chainId: input.chainId,
    asset: input.asset.toLowerCase(),
    venueId,
    poolId,
    pairLabel,
    href,
    window,
  };
}

export function scopeLine(scope: MarketScope): string {
  return `Attached market: chain ${scope.chainId}; asset ${scope.asset}; venue ${scope.venueId}; market ${scope.poolId}; pair ${scope.pairLabel}; window ${scope.window}; open ${scope.href}.`;
}

export function parseMarketScope(instructions: string): MarketScope | null {
  const line = attachmentLine(instructions);
  if (!line) return null;
  const timed = WINDOW_LINE.exec(line);
  if (timed) {
    const window = timed[6].trim();
    if (!isScopeWindow(window)) return null;
    return scopeFrom(timed, window, instructions);
  }
  const legacy = LEGACY_LINE.exec(line);
  if (!legacy) return null;
  return scopeFrom(legacy, "24h", instructions);
}

/** A missing line is an unscoped watch. A present line that does not parse is not a scope. */
export function readAttachedScope(instructions: string): AttachedScope {
  const present = attachmentLine(instructions) != null;
  return { present, scope: present ? parseMarketScope(instructions) : null };
}

const RESEARCH_PREFIX = "Research context: ";
const RESEARCH_KEYS = ["marketKey", "baseToken", "quoteToken", "assetSide", "window"] as const;

/**
 * Save-time check only. parseMarketScope stays tolerant so stored agents keep running; new or
 * edited definitions must not carry research context that the parser would silently discard.
 * Uses parseMarketScope's own exact checks (exact marketKey equality, no normalization).
 */
export function attachedResearchIssue(instructions: string): string | null {
  const lines = instructions.split("\n").filter((item) => item.trim().startsWith("Research context:"));
  if (lines.length === 0) return null;
  if (lines.length > 1) return "Research context must appear only once.";
  if (!lines[0].startsWith(RESEARCH_PREFIX)) return "Research context line is not in the saved format.";
  if (attachmentLine(instructions) == null) return "Research context requires an attached market.";
  let value: unknown;
  try {
    value = JSON.parse(lines[0].slice(RESEARCH_PREFIX.length));
  } catch {
    return "Research context is not valid JSON.";
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return "Research context must be an object.";
  const keys = Object.keys(value);
  if (keys.length !== RESEARCH_KEYS.length || !keys.every((key) => (RESEARCH_KEYS as readonly string[]).includes(key))) {
    return "Research context has unexpected or missing fields.";
  }
  if (!parseMarketScope(instructions)?.research) return "Research context does not match the attached market.";
  return null;
}

function attachmentLine(instructions: string): string | null {
  return instructions.split("\n").map((item) => item.trim()).find((item) => item.startsWith("Attached market:")) ?? null;
}

function scopeFrom(match: RegExpMatchArray, window: ScopeWindow, instructions: string): MarketScope | null {
  const chainId = Number(match[1]);
  if (!Number.isInteger(chainId) || chainId <= 0) return null;
  const researchLine = instructions.split("\n").find(item => item.startsWith("Research context: "));
  let research: MarketScope["research"];
  if (researchLine) {
    try {
      const value = JSON.parse(researchLine.slice("Research context: ".length));
      if (value.marketKey === `${chainId}:${match[3].trim()}:${match[4].trim()}` && isAssetAddress(value.baseToken) && isAssetAddress(value.quoteToken) && ["base", "quote"].includes(value.assetSide) && INTEL_WINDOWS.includes(value.window) && match[2].toLowerCase() === (value.assetSide === "base" ? value.baseToken : value.quoteToken).toLowerCase()) research = { marketKey: value.marketKey, baseToken: value.baseToken, quoteToken: value.quoteToken, assetSide: value.assetSide, window: value.window };
    } catch { /* Legacy scope still remains usable. */ }
  }
  return {
    ...(research ? { research } : {}),
    chainId,
    asset: match[2].toLowerCase(),
    venueId: match[3].trim(),
    poolId: match[4].trim(),
    pairLabel: match[5].trim(),
    href: match[7] ?? match[6],
    window,
  };
}

/** Instruction text without the attached-market line. Phrase compilation must not read pool/venue ids as signals. */
export function instructionBody(instructions: string): string {
  return instructions
    .split("\n")
    .filter((line) => !line.trim().startsWith("Attached market:") && !line.trim().startsWith("Research context:"))
    .join("\n")
    .trim();
}

export function withMarketScope(instructions: string, scope: MarketScope | null): string {
  const body = instructionBody(instructions);
  if (!scope) return body;
  return `${scopeLine(scope)}\n${scope.research ? `Research context: ${JSON.stringify(scope.research)}\n` : ""}${body}`;
}

function cleanToken(value: string): string {
  return value.replace(/[\s;]+/g, "").trim();
}

function cleanLabel(value: string): string {
  return value.replace(/[;\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 48);
}
