export const CHART_INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d", "1w"] as const;
export type ChartInterval = (typeof CHART_INTERVALS)[number];

export const DEFAULT_CHART_INTERVAL: ChartInterval = "5m";
export const DEFAULT_PRICE_CHART_STYLE = "candles" as const;

/** Most-recent indexed trades pulled for OHLCV aggregation. Bounded so the browser never downloads full history. */
export const CHART_TRADE_FETCH_LIMIT = 8_000;
export const CHART_CANDLE_LIMIT = 400;
