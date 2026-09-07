/**
 * Market Health is a non-financial, transparent indicator. Each component scores 0-100 and the total is a
 * weighted average. It is NOT a price prediction and is never used for on-chain logic.
 */
export type HealthInput = {
  liquidityUsd: number;
  volume24hUsd: number;
  holderCount: number;
  ageSeconds: number;
  oracleHealthy: boolean;
  tradesLast24h: number;
  status: string;
};

export type HealthScore = {
  score: number;
  components: { key: string; label: string; score: number; weight: number; detail: string }[];
};

const clamp = (v: number) => Math.max(0, Math.min(100, Math.round(v)));
const logScale = (value: number, floor: number, ceil: number) => {
  if (value <= floor) return 0;
  if (value >= ceil) return 100;
  return ((Math.log10(value) - Math.log10(floor)) / (Math.log10(ceil) - Math.log10(floor))) * 100;
};

export function marketHealth(i: HealthInput): HealthScore {
  const components = [
    {
      key: "liquidity",
      label: "Liquidity",
      weight: 0.3,
      score: clamp(logScale(i.liquidityUsd, 100, 1_000_000)),
      detail: "log-scaled between $100 and $1M",
    },
    {
      key: "volume",
      label: "24h volume",
      weight: 0.2,
      score: clamp(logScale(i.volume24hUsd, 100, 5_000_000)),
      detail: "log-scaled between $100 and $5M",
    },
    {
      key: "holders",
      label: "Holders",
      weight: 0.15,
      score: clamp(logScale(i.holderCount, 1, 10_000)),
      detail: "log-scaled between 1 and 10,000 holders",
    },
    {
      key: "age",
      label: "Age",
      weight: 0.1,
      score: clamp((i.ageSeconds / (30 * 86_400)) * 100),
      detail: "linear up to 30 days",
    },
    {
      key: "oracle",
      label: "Quote oracle",
      weight: 0.15,
      score: i.oracleHealthy ? 100 : 0,
      detail: "100 when the quote asset oracle is HEALTHY",
    },
    {
      key: "activity",
      label: "Trading activity",
      weight: 0.1,
      score: clamp(logScale(i.tradesLast24h, 1, 500)),
      detail: "log-scaled between 1 and 500 trades in 24h",
    },
  ];
  let score = components.reduce((s, c) => s + c.score * c.weight, 0);
  if (i.status === "PAUSED" || i.status === "DEPRECATED") score = Math.min(score, 20);
  return { score: clamp(score), components };
}
