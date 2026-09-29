import type { TrendProvider, TrendResult, TrendSignal } from "@/lib/agents/live/trends/provider";

export const EXTERNAL_STOCK_TREND_PROVIDER_ID = "external-stock-trend";

export function missingExternalStockTrend(env: Record<string, string | undefined> = process.env): TrendResult | null {
  const url = env.EXTERNAL_STOCK_TREND_API_URL?.trim();
  const key = env.EXTERNAL_STOCK_TREND_API_KEY?.trim();
  if (url && key) return null;
  return {
    available: false,
    provider: EXTERNAL_STOCK_TREND_PROVIDER_ID,
    reason: "External stock trend API credentials are not configured.",
  };
}

/**
 * One HTTP stock-trend adapter.
 * Missing credentials or a failed response stay unavailable. This module never fills in sample trends.
 */
export function createExternalStockTrendProvider(env: Record<string, string | undefined> = process.env): TrendProvider {
  return {
    id: EXTERNAL_STOCK_TREND_PROVIDER_ID,
    async load({ symbols }): Promise<TrendResult> {
      const missing = missingExternalStockTrend(env);
      if (missing) return missing;
      const url = env.EXTERNAL_STOCK_TREND_API_URL?.trim() ?? "";
      const key = env.EXTERNAL_STOCK_TREND_API_KEY?.trim() ?? "";
      try {
        const endpoint = new URL(url);
        if (symbols.length) endpoint.searchParams.set("symbols", symbols.join(","));
        const response = await fetch(endpoint, {
          headers: { authorization: `Bearer ${key}`, accept: "application/json" },
          signal: AbortSignal.timeout(2500),
          cache: "no-store",
        });
        if (!response.ok) {
          return {
            available: false,
            provider: EXTERNAL_STOCK_TREND_PROVIDER_ID,
            reason: `External stock trend API returned ${response.status}.`,
          };
        }
        const body = (await response.json()) as { signals?: unknown };
        const signals = parseTrendSignals(body.signals);
        if (!signals) {
          return {
            available: false,
            provider: EXTERNAL_STOCK_TREND_PROVIDER_ID,
            reason: "External stock trend API returned an unexpected payload.",
          };
        }
        return { available: true, provider: EXTERNAL_STOCK_TREND_PROVIDER_ID, signals };
      } catch {
        return {
          available: false,
          provider: EXTERNAL_STOCK_TREND_PROVIDER_ID,
          reason: "External stock trend API is unavailable.",
        };
      }
    },
  };
}

export function parseTrendSignals(value: unknown): TrendSignal[] | null {
  if (!Array.isArray(value)) return null;
  const signals: TrendSignal[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") return null;
    const record = row as Record<string, unknown>;
    if (typeof record.symbol !== "string" || !record.symbol.trim()) return null;
    if (typeof record.summary !== "string") return null;
    if (typeof record.observedAt !== "string" || Number.isNaN(Date.parse(record.observedAt))) return null;
    if (record.score != null && typeof record.score !== "number") return null;
    signals.push({
      symbol: record.symbol.trim(),
      score: typeof record.score === "number" ? record.score : null,
      summary: record.summary,
      observedAt: record.observedAt,
    });
  }
  return signals;
}
