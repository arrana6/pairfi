export const HOME_BOARDS = ["all", "pairfi", "trending", "new", "volume", "liquidity"] as const;
export type HomeBoard = (typeof HOME_BOARDS)[number];

export const HOME_VENUES = ["all", "pairfi", "uniswap-v4", "uniswap-v2"] as const;
export type HomeVenue = (typeof HOME_VENUES)[number];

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
