export const CHART_INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d", "1w"] as const;
export type ChartInterval = (typeof CHART_INTERVALS)[number];

/** Public DEXOMO-native chart. 5m, 1h, and 1d are required. 15m and 4h are derived from the same trades. */
export const PUBLIC_CHART_INTERVALS = ["5m", "15m", "1h", "4h", "1d"] as const;

export const DEFAULT_CHART_INTERVAL: ChartInterval = "5m";
export const DEFAULT_PRICE_CHART_STYLE = "candles" as const;

/** Most-recent indexed trades pulled for OHLCV aggregation. Bounded so the browser never downloads full history. */
export const CHART_TRADE_FETCH_LIMIT = 8_000;
export const CHART_CANDLE_LIMIT = 400;

/** Volume histogram share of candlestick chart height. Keep price action dominant. */
export const VOLUME_PANE_FRACTION = 0.16;
export const VOLUME_SCALE_MARGINS = { top: 1 - VOLUME_PANE_FRACTION, bottom: 0 } as const;
export const PRICE_SCALE_MARGINS = { top: 0.06, bottom: VOLUME_PANE_FRACTION + 0.02 } as const;
