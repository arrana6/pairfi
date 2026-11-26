export type ChartHistory = "empty" | "partial" | "complete" | "incomplete";

/** Indexed trade candles only. A short fetched window is partial; missing trades stay missing. */
export function chartHistory(input: { candleCount: number; indexedTrades: number; fetchedTrades: number }): ChartHistory {
  if (input.candleCount <= 0 || input.indexedTrades <= 0) return "empty";
  if (input.indexedTrades > input.fetchedTrades) return "partial";
  return "complete";
}
