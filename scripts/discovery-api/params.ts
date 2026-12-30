/**
 * Pure query-parameter contracts for the Discovery API (no I/O). A malformed request is a 400 with a stable
 * machine code, decided BEFORE a database connection or an admission slot is used. Existing accepted requests
 * keep working: an oversized `limit` is still clamped to the endpoint maximum, `venue=all` and empty
 * venue/base/quote/cursor mean "no filter", and `chainId` may be omitted (Discovery is Robinhood mainnet 4663).
 */
export const DISCOVERY_CHAIN_ID = 4663;
export const CANDLE_INTERVALS = ['1m', '5m', '1h', '1d'] as const;
export type CandleInterval = (typeof CANDLE_INTERVALS)[number];
export const MAX_MIN_USD = 10_000_000;

export class RequestError extends Error {
  constructor(readonly status: number, readonly code: string, readonly extra: Record<string, unknown> = {}) { super(code); }
}
type Params = { get(name: string): string | null; getAll(name: string): string[] };

/** Absent -> 4663. Present -> exactly one canonical positive integer that is 4663. Never falls back to 4663 for another chain. */
export function parseChainId(sp: Params): number {
  const values = sp.getAll('chainId');
  if (values.length === 0) return DISCOVERY_CHAIN_ID;
  if (values.length > 1 || !/^[1-9]\d{0,9}$/.test(values[0])) throw new RequestError(400, 'invalid_chain_id');
  if (Number(values[0]) !== DISCOVERY_CHAIN_ID) throw new RequestError(400, 'unsupported_chain_id', { supportedChainIds: [DISCOVERY_CHAIN_ID] });
  return DISCOVERY_CHAIN_ID;
}
/** Absent -> fallback. Present -> a positive integer; above `max` it is clamped. Anything else is a 400. */
export function parseLimit(sp: Params, fallback: number, max: number): number {
  const values = sp.getAll('limit');
  if (values.length === 0) return fallback;
  if (values.length > 1 || !/^\d{1,9}$/.test(values[0]) || Number(values[0]) < 1) throw new RequestError(400, 'invalid_limit');
  return Math.min(max, Number(values[0]));
}
export function parseCursor(sp: Params): string | null {
  const value = sp.get('cursor');
  if (value === null || value === '') return null;
  if (!/^[0-9A-Za-z:_.\-]{1,200}$/.test(value)) throw new RequestError(400, 'invalid_cursor');
  return value;
}
export function parseVenue(sp: Params): string | null {
  const value = sp.get('venue');
  if (value === null || value === '' || value === 'all') return null;
  if (!/^[a-z0-9-]{1,30}$/.test(value)) throw new RequestError(400, 'invalid_venue');
  return value;
}
export function parseAddressParam(sp: Params, name: 'base' | 'quote'): string | null {
  const value = sp.get(name);
  if (value === null || value === '') return null;
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) throw new RequestError(400, 'invalid_address', { field: name });
  return value.toLowerCase();
}
export function parseInterval(sp: Params): CandleInterval {
  const values = sp.getAll('interval');
  if (values.length === 0) return '5m';
  if (values.length > 1 || !(CANDLE_INTERVALS as readonly string[]).includes(values[0])) throw new RequestError(400, 'invalid_interval', { supported: [...CANDLE_INTERVALS] });
  return values[0] as CandleInterval;
}
export function assertInterval(interval: string): asserts interval is CandleInterval {
  if (!(CANDLE_INTERVALS as readonly string[]).includes(interval)) throw new RequestError(400, 'invalid_interval', { supported: [...CANDLE_INTERVALS] });
}
/** Absent/empty -> no USD filter. Present -> a positive plain decimal up to MAX_MIN_USD. */
export function parseMinUsd(sp: Params): number | null {
  const values = sp.getAll('minUsd');
  if (values.length === 0 || (values.length === 1 && values[0] === '')) return null;
  if (values.length > 1 || !/^\d{1,8}(\.\d{1,6})?$/.test(values[0])) throw new RequestError(400, 'invalid_min_usd');
  const n = Number(values[0]);
  if (!(n > 0) || n > MAX_MIN_USD) throw new RequestError(400, 'invalid_min_usd');
  return n;
}
export type MarketsQuery = { chainId: number; venue: string | null; cursor: string | null; limit: number; base: string | null; quote: string | null };
export function parseMarketsQuery(sp: Params): MarketsQuery {
  return { chainId: parseChainId(sp), venue: parseVenue(sp), cursor: parseCursor(sp), limit: parseLimit(sp, 50, 50), base: parseAddressParam(sp, 'base'), quote: parseAddressParam(sp, 'quote') };
}
export type SwapsQuery = { cursor: string | null; limit: number; minUsd: number | null };
export function parseSwapsQuery(sp: Params): SwapsQuery {
  return { cursor: parseCursor(sp), limit: parseLimit(sp, 25, 50), minUsd: parseMinUsd(sp) };
}
export type CandlesQuery = { interval: CandleInterval; limit: number };
export function parseCandlesQuery(sp: Params): CandlesQuery {
  return { interval: parseInterval(sp), limit: parseLimit(sp, 400, 1000) };
}
