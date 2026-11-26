export const HOME_BOARDS = ["all", "pairfi", "trending", "new", "volume", "liquidity", "gainers", "losers"] as const;
export type HomeBoard = (typeof HOME_BOARDS)[number];

export const HOME_VENUES = ["all", "pairfi", "uniswap-v4", "uniswap-v3", "uniswap-v2"] as const;
export type HomeVenue = (typeof HOME_VENUES)[number];

/** Venues the terminal screener can query. Uniswap V3 stays in HOME_VENUES for parseHomeVenue, but it is not live-indexed. */
export const TERMINAL_SCREENER_VENUES = ["all", "pairfi", "uniswap-v4", "uniswap-v2"] as const;

export const DISCOVERY_SCREENER_VENUES = ["uniswap-v4", "uniswap-v3", "uniswap-v2"] as const;

export function isDiscoveryScreenerVenue(venue: string): boolean {
  return (DISCOVERY_SCREENER_VENUES as readonly string[]).includes(venue);
}

/** V4 pool ids are 32 bytes. V2 and V3 pool ids are contract addresses. */
export function discoveryPoolAddressLength(venueId: string): 42 | 66 | null {
  if (venueId === "uniswap-v4") return 66;
  if (venueId === "uniswap-v2" || venueId === "uniswap-v3") return 42;
  return null;
}

export function wantPairFi(board: HomeBoard, venue: HomeVenue): boolean {
  // PairFi rows have no proven 24h price change. Do not place them on these boards.
  if (board === "gainers" || board === "losers") return false;
  if (isDiscoveryScreenerVenue(venue)) return false;
  if (board === "pairfi") return true;
  return venue === "all" || venue === "pairfi";
}

export const HOME_DEFAULT_LIMIT = 25;
export const HOME_MAX_LIMIT = 50;

/**
 * Transparent trending rank. Never displayed. Missing inputs count as 0.
 *
 * score = volume24hUsd
 *       + trades24h * 25
 *       + recencyBoost
 *
 * recencyBoost = last trade < 1h → 100; < 24h → 10; else 0
 */
export function homeTrendingScore(input: {
  volume24hUsd: string | null;
  trades24h: number | null;
  lastTradeAt: string | null;
  now?: number;
}): number {
  const vol = Number(input.volume24hUsd ?? 0);
  const trades = input.trades24h ?? 0;
  const now = input.now ?? Date.now();
  let recency = 0;
  if (input.lastTradeAt) {
    const age = now - new Date(input.lastTradeAt).getTime();
    if (Number.isFinite(age) && age >= 0) {
      if (age < 3_600_000) recency = 100;
      else if (age < 86_400_000) recency = 10;
    }
  }
  return (Number.isFinite(vol) ? vol : 0) + trades * 25 + recency;
}

export function clampHomeLimit(raw: string | number | null | undefined): number {
  const n = Number(raw ?? HOME_DEFAULT_LIMIT);
  if (!Number.isFinite(n) || n <= 0) return HOME_DEFAULT_LIMIT;
  return Math.min(Math.floor(n), HOME_MAX_LIMIT);
}

export function parseHomeBoard(raw: string | null | undefined): HomeBoard {
  return HOME_BOARDS.includes(raw as HomeBoard) ? (raw as HomeBoard) : "all";
}

export function parseHomeVenue(raw: string | null | undefined): HomeVenue {
  return HOME_VENUES.includes(raw as HomeVenue) ? (raw as HomeVenue) : "all";
}

export const ACTIVITY_WINDOWS = ["1h", "24h", "7d"] as const;
export type ActivityWindow = (typeof ACTIVITY_WINDOWS)[number];

export function activityWindowMs(active: ActivityWindow): number {
  return active === "1h" ? 3_600_000 : active === "24h" ? 86_400_000 : 7 * 86_400_000;
}

/** Inclusive indexed-swap window ending at `now`. A missing timestamp is outside it. */
export function indexedActivityRange(now: Date, active: ActivityWindow): { since: Date; until: Date } {
  return { since: new Date(now.getTime() - activityWindowMs(active)), until: now };
}

/**
 * Active filters use the last indexed swap time, not the existence of a pool.
 * Null, unparseable, future, and out-of-window timestamps fail. This does not
 * prove every swap inside the window was indexed.
 */
export function passesIndexedActivity(
  lastSwapAt: Date | null | undefined,
  now: Date,
  active: ActivityWindow,
): boolean {
  if (lastSwapAt == null) return false;
  const last = lastSwapAt.getTime();
  if (!Number.isFinite(last)) return false;
  const { since, until } = indexedActivityRange(now, active);
  return last >= since.getTime() && last <= until.getTime();
}

export type CatalogBounds = {
  minLiq: number | null;
  maxLiq: number | null;
  minVol: number | null;
  maxVol: number | null;
  active: ActivityWindow | null;
};

export function catalogBoundsActive(bounds: CatalogBounds | undefined): boolean {
  if (!bounds) return false;
  return bounds.minLiq != null || bounds.maxLiq != null || bounds.minVol != null || bounds.maxVol != null || bounds.active != null;
}

function boundNumber(value: string | null | undefined, name: string): { ok: true; value: number | null } | { ok: false; message: string } {
  const text = value?.trim() ?? "";
  if (!text) return { ok: true, value: null };
  if (!/^-?\d+(\.\d+)?$/.test(text)) return { ok: false, message: `${name} must be a number.` };
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) return { ok: false, message: `${name} must be a number.` };
  return { ok: true, value: parsed };
}

export function parseCatalogBounds(raw: {
  minLiq?: string | null;
  maxLiq?: string | null;
  minVol?: string | null;
  maxVol?: string | null;
  active?: string | null;
}): { ok: true; bounds: CatalogBounds } | { ok: false; message: string } {
  const minLiq = boundNumber(raw.minLiq, "minLiq");
  if (!minLiq.ok) return minLiq;
  const maxLiq = boundNumber(raw.maxLiq, "maxLiq");
  if (!maxLiq.ok) return maxLiq;
  const minVol = boundNumber(raw.minVol, "minVol");
  if (!minVol.ok) return minVol;
  const maxVol = boundNumber(raw.maxVol, "maxVol");
  if (!maxVol.ok) return maxVol;
  const activeText = raw.active?.trim() ?? "";
  if (activeText && !ACTIVITY_WINDOWS.includes(activeText as ActivityWindow)) {
    return { ok: false, message: "active must be 1h, 24h, or 7d." };
  }
  return {
    ok: true,
    bounds: {
      minLiq: minLiq.value,
      maxLiq: maxLiq.value,
      minVol: minVol.value,
      maxVol: maxVol.value,
      active: activeText ? activeText as ActivityWindow : null,
    },
  };
}
