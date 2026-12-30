export function emptyChartMessage(input: { metric: string; observations: number; points: number; tradeCandles: number; candles: boolean; stale: boolean }): string {
  if (input.stale) return "No drawable history in the last successful observation; refresh unavailable.";
  if (!input.observations) return "No chart history for this interval.";
  if (input.metric === "mcap" && !input.points) return "FDV inputs are unavailable for this history.";
  if (!input.candles && !input.points) return "The selected metric or denomination is unavailable for the returned history.";
  if (input.observations === 1 || (!input.candles && input.points === 1)) return "One observation is available; too few points for this visualization.";
  if (input.candles && !input.tradeCandles) return "Snapshot observations are available, but no indexed trade candles exist for this interval. Select Line to view the snapshots.";
  return "Too few usable observations for this visualization.";
}
