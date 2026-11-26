import { formatPlain, mulPlain, parsePlain, subPlain, divPlain } from "@/lib/decimal-plain";

/** 24h window length. An anchor older than the lookback is not a 24h print. */
export const WINDOW_ANCHOR_MS = 86_400_000;
/**
 * One hour, the same bucket the hosted Discovery SQL uses for a 1440-minute anchor
 * (the 1h candle immediately before the window). A six-hour lookback would treat a
 * print from up to 30 hours ago as a 24h return, so that percentage is withheld.
 */
export const WINDOW_ANCHOR_LOOKBACK_MS = 3_600_000;

/**
 * True when `anchorAtMs` is the last print at or just before the window opened.
 * A print from days earlier must not be shown as a 24h change.
 */
export function isWindowAnchor(
  anchorAtMs: number | null | undefined,
  nowMs: number,
  windowMs = WINDOW_ANCHOR_MS,
  lookbackMs = WINDOW_ANCHOR_LOOKBACK_MS,
): boolean {
  if (typeof anchorAtMs !== "number" || !Number.isFinite(anchorAtMs) || !Number.isFinite(nowMs)) return false;
  const openedAt = nowMs - windowMs;
  return anchorAtMs <= openedAt && anchorAtMs >= openedAt - lookbackMs;
}

export function percentChange(before: string | null, after: string | null): string | null {
  const a = parsePlain(before);
  const b = parsePlain(after);
  if (!a || !b || a.unscaled === 0n) return null;
  const delta = subPlain(b, a);
  if (!delta) return null;
  const ratio = divPlain(delta, a, 8);
  if (!ratio) return null;
  const hundred = parsePlain("100");
  if (!hundred) return null;
  const pct = mulPlain(ratio, hundred);
  if (!pct) return null;
  return formatPlain(pct, { maxFrac: 4, minFrac: 0, grouping: false, stripTrailing: true });
}
