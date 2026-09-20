import { formatPlain, mulPlain, parsePlain, subPlain, divPlain } from "@/lib/decimal-plain";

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
