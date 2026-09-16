import { containsScientific, divPlain, formatPlain, isZero, mulPlain, parsePlain, subPlain } from "@/lib/decimal-plain";
import { formatOhlcvPrice } from "@/lib/chart/ohlcv";

export type OhlcValues = {
  o: string;
  h: string;
  l: string;
  c: string;
};

export type OhlcHeaderInput = {
  pairLabel: string;
  interval: string;
  unit: "usd" | "quote";
  quoteSymbol: string;
  latest: OhlcValues;
  hovered: OhlcValues | null;
};

export type OhlcHeaderView = {
  title: string;
  open: string;
  high: string;
  low: string;
  close: string;
  changePct: number | null;
  changeLabel: string;
  up: boolean;
  source: "hover" | "latest";
};

/** Open → close percent for one real candle. Null when open is zero. */
export function candleChangePct(open: string, close: string): number | null {
  const o = parsePlain(open);
  const c = parsePlain(close);
  if (!o || !c || isZero(o)) return null;
  const q = divPlain(subPlain(c, o), o, 12);
  if (!q) return null;
  const hundred = parsePlain("100");
  if (!hundred) return null;
  const n = Number(formatPlain(mulPlain(q, hundred), { maxFrac: 12, grouping: false }));
  return Number.isFinite(n) ? n : null;
}

export function formatCandleChangePct(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return "—";
  if (pct === 0) return "0.00%";
  const sign = pct > 0 ? "+" : "-";
  const abs = Math.abs(pct);
  const digits = abs < 0.01 ? Math.min(4, Math.max(2, Math.ceil(-Math.log10(abs)))) : 2;
  const body = abs.toFixed(digits);
  if (containsScientific(body)) return `${sign}${abs.toFixed(2)}%`;
  return `${sign}${body}%`;
}

/**
 * Compact OHLC row model. Uses the hovered/crosshair candle when present,
 * otherwise the latest real candle. Values are never invented.
 */
export function ohlcHeaderView(input: OhlcHeaderInput): OhlcHeaderView {
  const src = input.hovered ?? input.latest;
  const changePct = candleChangePct(src.o, src.c);
  return {
    title: `${input.pairLabel} · ${input.interval}`,
    open: formatOhlcvPrice(src.o, input.unit, input.quoteSymbol),
    high: formatOhlcvPrice(src.h, input.unit, input.quoteSymbol),
    low: formatOhlcvPrice(src.l, input.unit, input.quoteSymbol),
    close: formatOhlcvPrice(src.c, input.unit, input.quoteSymbol),
    changePct,
    changeLabel: formatCandleChangePct(changePct),
    up: changePct === null ? true : changePct >= 0,
    source: input.hovered ? "hover" : "latest",
  };
}
