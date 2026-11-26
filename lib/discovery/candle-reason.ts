import { DISCOVERY_CHAIN_ID } from "./constants";

const INDEXED_VENUES = new Set(["uniswap-v2", "uniswap-v4"]);

export type CandleEmptyCode =
  | "unsupported_chain"
  | "unsupported_venue"
  | "indexer_unavailable"
  | "indexer_stale"
  | "indexer_unknown"
  | "history_gap"
  | "no_indexed_candles";

export type CandleEmptyReason = { code: CandleEmptyCode; message: string };

const MESSAGES: Record<CandleEmptyCode, string> = {
  unsupported_chain: "Discovery history is indexed on chain 4663.",
  unsupported_venue: "This venue is not indexed for chart history.",
  indexer_unavailable: "Indexer freshness is unavailable.",
  indexer_stale: "Indexer checkpoint is stale.",
  indexer_unknown: "Indexer checkpoint was not found.",
  history_gap: "Indexed history has a gap in the retained window.",
  no_indexed_candles: "No indexed candles in the retained window.",
};

/**
 * Why a chart has no bars. Quiet gaps inside a non-empty series are not a reason.
 * Null means the series has candles, or no empty-state explanation applies.
 */
export function candleEmptyReason(input: {
  chainId: number;
  venueId: string;
  candleCount: number;
  completeness?: "canonical" | "incomplete" | "unverified" | "expired" | null;
  freshness?: "fresh" | "stale" | "unknown" | "unavailable" | null;
}): CandleEmptyReason | null {
  if (input.candleCount > 0) return null;
  const code = emptyCode(input);
  return code ? { code, message: MESSAGES[code] } : null;
}

function emptyCode(input: {
  chainId: number;
  venueId: string;
  completeness?: "canonical" | "incomplete" | "unverified" | "expired" | null;
  freshness?: "fresh" | "stale" | "unknown" | "unavailable" | null;
}): CandleEmptyCode | null {
  if (input.chainId !== DISCOVERY_CHAIN_ID) return "unsupported_chain";
  if (!INDEXED_VENUES.has(input.venueId)) return "unsupported_venue";
  if (input.freshness === "unavailable") return "indexer_unavailable";
  if (input.freshness === "stale") return "indexer_stale";
  if (input.freshness === "unknown") return "indexer_unknown";
  if (input.completeness === "incomplete") return "history_gap";
  return "no_indexed_candles";
}
