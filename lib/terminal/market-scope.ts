import { INTEL_WINDOWS, type IntelWindowId } from "@/lib/intel/constants";

/**
 * Market attachment stored in the existing instructions field.
 * The line avoids words the strategy compiler treats as signals.
 */

const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const SCOPE_LINE =
  /^Attached market: chain (\d+); asset (0x[a-fA-F0-9]{40}); venue ([^;]+); market ([^;]+); pair ([^;]+); open (\S+)\.$/;

export type MarketScope = {
  chainId: number;
  asset: string;
  venueId: string;
  poolId: string;
  pairLabel: string;
  href: string;
  research?: { marketKey: string; baseToken: string; quoteToken: string; assetSide: "base" | "quote"; window: IntelWindowId };
};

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
}): MarketScope | null {
  if (!Number.isInteger(input.chainId) || input.chainId <= 0) return null;
  if (!isAssetAddress(input.asset)) return null;
  const venueId = cleanToken(input.venueId);
  const poolId = cleanToken(input.poolId);
  const pairLabel = cleanLabel(input.pairLabel);
  const href = cleanToken(input.href);
  if (!venueId || !poolId || !pairLabel || !href.startsWith("/")) return null;
  return {
    chainId: input.chainId,
    asset: input.asset.toLowerCase(),
    venueId,
    poolId,
    pairLabel,
    href,
  };
}

export function scopeLine(scope: MarketScope): string {
  return `Attached market: chain ${scope.chainId}; asset ${scope.asset}; venue ${scope.venueId}; market ${scope.poolId}; pair ${scope.pairLabel}; open ${scope.href}.`;
}

export function parseMarketScope(instructions: string): MarketScope | null {
  const line = instructions.split("\n").map((item) => item.trim()).find((item) => item.startsWith("Attached market:"));
  if (!line) return null;
  const match = SCOPE_LINE.exec(line);
  if (!match) return null;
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
    href: match[6],
  };
}

export function withMarketScope(instructions: string, scope: MarketScope | null): string {
  const body = instructions
    .split("\n")
    .filter((line) => !line.trim().startsWith("Attached market:") && !line.trim().startsWith("Research context:"))
    .join("\n")
    .trim();
  if (!scope) return body;
  return `${scopeLine(scope)}\n${scope.research ? `Research context: ${JSON.stringify(scope.research)}\n` : ""}${body}`;
}

function cleanToken(value: string): string {
  return value.replace(/[\s;]+/g, "").trim();
}

function cleanLabel(value: string): string {
  return value.replace(/[;\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 48);
}
