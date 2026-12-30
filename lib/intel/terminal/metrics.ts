import { addPlain, divPlain, formatPlain, parsePlain, subPlain } from "@/lib/decimal-plain";
import type { IntelligenceMetric, MetricComparison } from "./types";

export function decimal(value: string | number | null | undefined): string | null {
  if (value == null || String(value).trim() === "" || !Number.isFinite(Number(value))) return null;
  const parsed = parsePlain(value);
  return parsed ? formatPlain(parsed, { maxFrac: 30, grouping: false, stripTrailing: true }) : null;
}
export function calculate(a: string, b: string, operation: "add" | "subtract" | "divide"): string | null {
  const left = parsePlain(a), right = parsePlain(b);
  if (!left || !right) return null;
  const value = operation === "add" ? addPlain(left, right) : operation === "subtract" ? subPlain(left, right) : divPlain(left, right, 30);
  return value ? formatPlain(value, { maxFrac: 30, grouping: false, stripTrailing: true }) : null;
}
export function sum(values: string[]): string | null {
  return values.reduce<string | null>((a, b) => a == null ? null : calculate(a, b, "add"), "0");
}
export function metric(value: string | number | null | undefined, unit: string, now: Date, asOf: string | null, evidenceIds: string[] = [], partial = false, reason?: string): IntelligenceMetric {
  const parsed = decimal(value);
  const at = asOf == null ? NaN : Date.parse(asOf);
  const age = Number.isFinite(at) && at <= now.getTime() ? (now.getTime() - at) / 1000 : null;
  const valid = parsed != null && evidenceIds.length > 0 && age !== null;
  return {
    value: valid ? parsed : null, unit,
    availability: !valid ? "unavailable" : partial ? "partial" : "available",
    confidence: !valid ? "unavailable" : partial || age > 900 ? "low" : "high",
    freshness: { asOf: age == null ? null : asOf, ageSeconds: age, status: age == null ? "unknown" : age > 900 ? "stale" : "fresh" },
    evidenceIds: [...new Set(evidenceIds)],
    reason: !valid ? reason ?? "MISSING_FACT_OR_COVERAGE" : partial ? reason ?? "PARTIAL_SOURCE_COVERAGE" : null,
  };
}
export function derived(value: string | number | null, unit: string, inputs: IntelligenceMetric[], now: Date, reason?: string): IntelligenceMetric {
  const usable = inputs.length > 0 && inputs.every(m => m.value != null);
  // Freshness follows the newest endpoint; older comparison operands remain visible individually.
  const dates = inputs.flatMap(m => m.freshness.asOf ? [m.freshness.asOf] : []).sort();
  return metric(usable ? value : null, unit, now, dates.at(-1) ?? null, inputs.flatMap(m => m.evidenceIds), inputs.some(m => m.availability === "partial"), reason);
}
export function compare(current: IntelligenceMetric, previous: IntelligenceMetric, now: Date): MetricComparison {
  const inputs = [current, previous];
  const delta = current.value != null && previous.value != null ? calculate(current.value, previous.value, "subtract") : null;
  const positiveDenominator = previous.value != null && Number(previous.value) > 0;
  const ratio = positiveDenominator && current.value != null ? calculate(current.value, previous.value!, "divide") : null;
  const percent = positiveDenominator && delta != null ? calculate(calculate(delta, previous.value!, "divide")!, "0.01", "divide") : null;
  return { delta: derived(delta, current.unit, inputs, now), percent: derived(percent, "percent", inputs, now, "MISSING_OR_NONPOSITIVE_BASELINE"), ratio: derived(ratio, "ratio", inputs, now, "MISSING_OR_NONPOSITIVE_BASELINE") };
}
