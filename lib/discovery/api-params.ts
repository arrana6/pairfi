/**
 * Fail-closed query parsers for the public Discovery HTTP routes.
 * A malformed request is a 400 with a stable machine code. These helpers never
 * open a database, never invent a default for a present-but-invalid value, and
 * never coerce an unknown candle interval onto 5m.
 */
export const DISCOVERY_API_CHAIN_ID = 4663;
export const DISCOVERY_API_MAX_MIN_USD = 10_000_000;

export class DiscoveryRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

type Params = { get(name: string): string | null; getAll(name: string): string[] };

function single(sp: Params, name: string): string | null {
  const values = sp.getAll(name);
  if (values.length === 0) return null;
  if (values.length > 1) {
    const code = name === "minUsd" ? "invalid_min_usd" : name === "chainId" ? "invalid_chain_id" : name === "base" || name === "quote" ? "invalid_address" : `invalid_${name}`;
    throw new DiscoveryRequestError(400, code, name === "base" || name === "quote" ? { field: name } : {});
  }
  return values[0];
}

/** Absent -> 4663. Present -> exactly 4663. Another chain is never answered with 4663 rows. */
export function parseDiscoveryChainId(sp: Params): number {
  const raw = single(sp, "chainId");
  if (raw === null) return DISCOVERY_API_CHAIN_ID;
  if (!/^[1-9]\d{0,9}$/.test(raw)) throw new DiscoveryRequestError(400, "invalid_chain_id");
  if (Number(raw) !== DISCOVERY_API_CHAIN_ID) {
    throw new DiscoveryRequestError(400, "unsupported_chain_id", { supportedChainIds: [DISCOVERY_API_CHAIN_ID] });
  }
  return DISCOVERY_API_CHAIN_ID;
}

/** Absent -> fallback. Present -> a positive integer; above `max` it is clamped. Anything else is a 400. */
export function parseDiscoveryLimit(sp: Params, fallback: number, max: number): number {
  const raw = single(sp, "limit");
  if (raw === null) return fallback;
  if (!/^\d{1,9}$/.test(raw) || Number(raw) < 1) throw new DiscoveryRequestError(400, "invalid_limit");
  return Math.min(max, Number(raw));
}

export function parseDiscoveryCursor(sp: Params): string | null {
  const raw = single(sp, "cursor");
  if (raw === null || raw === "") return null;
  if (!/^[0-9A-Za-z:_.\-]{1,200}$/.test(raw)) throw new DiscoveryRequestError(400, "invalid_cursor");
  return raw;
}

/** Absent/empty -> no USD filter. Present -> a positive plain decimal up to DISCOVERY_API_MAX_MIN_USD. */
export function parseDiscoveryMinUsd(sp: Params): number | null {
  const values = sp.getAll("minUsd");
  if (values.length === 0 || (values.length === 1 && values[0] === "")) return null;
  if (values.length > 1 || !/^\d{1,8}(\.\d{1,6})?$/.test(values[0])) {
    throw new DiscoveryRequestError(400, "invalid_min_usd");
  }
  const n = Number(values[0]);
  if (!(n > 0) || n > DISCOVERY_API_MAX_MIN_USD) throw new DiscoveryRequestError(400, "invalid_min_usd");
  return n;
}

export function parseDiscoveryVenue(sp: Params): string | null {
  const raw = single(sp, "venue");
  if (raw === null || raw === "" || raw === "all") return null;
  if (!/^[a-z0-9-]{1,30}$/.test(raw)) throw new DiscoveryRequestError(400, "invalid_venue");
  return raw;
}

export function parseDiscoveryAddressParam(sp: Params, name: "base" | "quote"): string | null {
  const raw = single(sp, name);
  if (raw === null || raw === "") return null;
  if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) throw new DiscoveryRequestError(400, "invalid_address", { field: name });
  return raw.toLowerCase();
}

export function parseDiscoveryInterval(sp: Params, fallback = "5m"): string {
  const raw = single(sp, "interval");
  if (raw === null) return fallback;
  return raw;
}

export function discoveryRequestFailure(error: unknown): { message: string; status: number; code: string; details?: unknown } | null {
  if (!(error instanceof DiscoveryRequestError)) return null;
  const messages: Record<string, string> = {
    invalid_chain_id: "Invalid chainId",
    unsupported_chain_id: "Unsupported chainId. Supported: 4663",
    invalid_limit: "Invalid limit",
    invalid_cursor: "Invalid cursor",
    invalid_min_usd: "Invalid minUsd",
    invalid_interval: "Invalid interval",
    invalid_venue: "Invalid venue",
    invalid_address: "Invalid address",
  };
  return {
    message: messages[error.code] ?? "Invalid discovery request",
    status: error.status,
    code: error.code,
    details: Object.keys(error.extra).length ? error.extra : undefined,
  };
}
