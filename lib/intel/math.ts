import { addPlain, cmpAbs, formatPlain, parsePlain, subPlain, divPlain, type PlainDec } from "@/lib/decimal-plain";
import { CHANGE_WINDOWS, INTEL_WINDOW_MS, INTEL_WINDOWS, type ChangeWindowId, type IntelWindowId } from "./constants";

export function parseWindowId(value: string | null | undefined, fallback: IntelWindowId = "24h"): IntelWindowId {
  const v = (value ?? "").trim().toLowerCase();
  return (INTEL_WINDOWS as readonly string[]).includes(v) ? (v as IntelWindowId) : fallback;
}

export function windowMs(id: IntelWindowId): number {
  return INTEL_WINDOW_MS[id];
}

export function isChangeWindow(id: string): id is ChangeWindowId {
  return (CHANGE_WINDOWS as readonly string[]).includes(id);
}

export function inWindow(iso: string, now: Date, ms: number): boolean {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return false;
  return t >= now.getTime() - ms && t <= now.getTime();
}

export function inRange(iso: string, start: Date, end: Date): boolean {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return false;
  return t >= start.getTime() && t < end.getTime();
}

export function zeroPlain(): string {
  return "0";
}

export function asPlain(value: string | number | null | undefined): string | null {
  const p = parsePlain(value);
  if (!p) return null;
  return formatPlain(p, { maxFrac: 30, grouping: false, stripTrailing: true });
}

export function absPlain(value: string | null | undefined): string {
  const p = parsePlain(value);
  if (!p) return "0";
  return formatPlain({ ...p, neg: false }, { maxFrac: 30, grouping: false, stripTrailing: true });
}

export function signedPlain(value: string | null | undefined): PlainDec {
  return parsePlain(value) ?? { neg: false, unscaled: 0n, scale: 0 };
}

export function cmpSigned(a: string, b: string): number {
  const pa = signedPlain(a);
  const pb = signedPlain(b);
  if (pa.neg !== pb.neg) return pa.neg ? -1 : 1;
  const c = cmpAbs(pa, pb);
  return pa.neg ? -c : c;
}

export function sumPlain(values: Array<string | null | undefined>): string {
  let acc: PlainDec = { neg: false, unscaled: 0n, scale: 0 };
  for (const value of values) {
    const p = parsePlain(value);
    if (p) acc = addPlain(acc, p);
  }
  return formatPlain(acc, { maxFrac: 30, grouping: false, stripTrailing: true });
}

export function subPlainStr(a: string, b: string): string {
  const pa = parsePlain(a);
  const pb = parsePlain(b);
  if (!pa || !pb) return "0";
  return formatPlain(subPlain(pa, pb), { maxFrac: 30, grouping: false, stripTrailing: true });
}

export function pctChange(current: string | number, previous: string | number): string | null {
  const cur = parsePlain(String(current));
  const prev = parsePlain(String(previous));
  if (!cur || !prev || prev.unscaled === 0n) return null;
  const delta = subPlain(cur, prev);
  const ratio = divPlain(delta, prev, 8);
  if (!ratio) return null;
  return formatPlain(ratio, { maxFrac: 8, grouping: false, stripTrailing: true });
}

export function deltaValue(current: string | number, previous: string | number): string {
  return subPlainStr(String(current), String(previous));
}

export function percentileThreshold(values: string[], percentile: number): string | null {
  const parsed = values.map((v) => parsePlain(v)).filter((v): v is PlainDec => v != null && v.unscaled > 0n);
  if (parsed.length === 0) return null;
  parsed.sort((a, b) => cmpAbs(a, b));
  const idx = Math.min(parsed.length - 1, Math.max(0, Math.ceil(percentile * parsed.length) - 1));
  return formatPlain(parsed[idx]!, { maxFrac: 30, grouping: false, stripTrailing: true });
}

export function humanizeRaw(raw: string, decimals: number | null | undefined): string | null {
  const p = parsePlain(raw);
  if (!p || decimals == null || decimals < 0 || decimals > 36) return null;
  const scale = { ...p, scale: p.scale + decimals };
  return formatPlain(scale, { maxFrac: Math.min(18, decimals), grouping: false, stripTrailing: true });
}

export function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}
