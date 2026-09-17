import { getAddress } from "viem";

export const INDEXING_WAIT_MESSAGE = "Token created. Waiting for indexing…";
export const TOKEN_NOT_FOUND_MESSAGE = "Token not found";

export type TokenIndexingGate =
  | "LOADING"
  | "INDEXING"
  | "READY"
  | "NOT_FOUND";

export function normalizeTokenAddress(address: string): string {
  const trimmed = address.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
    throw new Error("Invalid token address");
  }
  return trimmed.toLowerCase();
}

export function tokenAddressesMatch(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return normalizeTokenAddress(a) === normalizeTokenAddress(b);
}

export function checksumTokenAddress(address: string): string {
  return getAddress(normalizeTokenAddress(address));
}

export function resolveTokenIndexingGate(input: {
  loading: boolean;
  tokenFound: boolean;
  knownOnchain?: boolean;
}): TokenIndexingGate {
  if (input.loading) return "LOADING";
  if (input.tokenFound) return "READY";
  if (input.knownOnchain) return "INDEXING";
  return "NOT_FOUND";
}

export function tokenLookupUserMessage(gate: TokenIndexingGate): string {
  if (gate === "INDEXING" || gate === "LOADING") return INDEXING_WAIT_MESSAGE;
  return TOKEN_NOT_FOUND_MESSAGE;
}

export function launchMarketCanResolveStandaloneToken(token: { address: string } | null, pairCount: number): boolean {
  return Boolean(token?.address) && pairCount >= 0;
}
