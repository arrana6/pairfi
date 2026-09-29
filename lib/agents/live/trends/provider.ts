/** Replaceable external trend source. Pair Scout must not hardcode one vendor. */

export type TrendSignal = {
  symbol: string;
  score: number | null;
  summary: string;
  observedAt: string;
};

export type TrendResult =
  | { available: true; provider: string; signals: TrendSignal[] }
  | { available: false; provider: string; reason: string };

export interface TrendProvider {
  readonly id: string;
  load(input: { symbols: string[] }): Promise<TrendResult>;
}
