import { timingSafeEqual } from "node:crypto";

export const DISCOVERY_CACHE_CONTROL = "no-store";
export const DISCOVERY_RESPONSE_LIMIT = 50;

export function discoveryAuth(header: string | undefined, token: string): boolean {
  const auth = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  if (auth.length !== expected.length || token.length < 32) return false;
  return timingSafeEqual(auth, expected);
}

export function rejectWrongChain(pathname: string): boolean {
  return /\/46630(?:\/|$)/.test(pathname);
}

export function discoveryRoute(pathname: string):
  | { kind: "contract"; address: string }
  | { kind: "market"; chainId: "4663"; venueId: string; id: string; evidence: boolean }
  | { kind: "status" }
  | { kind: "not_found" } {
  if (pathname === "/status") return { kind: "status" };
  const contract = pathname.match(/^\/contracts\/(0x[0-9a-fA-F]{40})$/);
  if (contract) return { kind: "contract", address: contract[1].toLowerCase() };
  const market = pathname.match(/^\/markets\/4663\/(uniswap-v[234])\/(0x[0-9a-fA-F]{40}|0x[0-9a-fA-F]{64})(?:\/(evidence|swaps|candles))?$/);
  if (market) {
    const pool = market[2].toLowerCase();
    return { kind: "market", chainId: "4663", venueId: market[1], id: `4663:${market[1]}:${pool}`, evidence: market[3] === "evidence" };
  }
  return { kind: "not_found" };
}

export function planDiscoveryRead(pathname: string):
  | { op: "wrong_chain" }
  | { op: "status" }
  | { op: "contract"; address: string }
  | { op: "market-evidence"; id: string }
  | { op: "market"; id: string }
  | { op: "not_found" } {
  if (rejectWrongChain(pathname)) return { op: "wrong_chain" };
  const route = discoveryRoute(pathname);
  if (route.kind === "status") return { op: "status" };
  if (route.kind === "contract") return { op: "contract", address: route.address };
  if (route.kind === "market" && route.evidence) return { op: "market-evidence", id: route.id };
  if (route.kind === "market") return { op: "market", id: route.id };
  return { op: "not_found" };
}

export function boundedDiscoveryLimit(value: unknown, fallback = 25): number {
  const parsed = Math.floor(Number(value));
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, DISCOVERY_RESPONSE_LIMIT);
}
