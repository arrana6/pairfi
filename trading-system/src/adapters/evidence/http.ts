import { TradingError } from "../../domain/errors.ts";
import type { EvidenceBundle, EvidenceClient } from "./types.ts";

/**
 * Pending route: GET {EVIDENCE_BASE_URL}/api/evidence/markets/:pairId
 * The main DApp does not implement this. Failures are returned as-is.
 * This adapter does not fall back to fixtures.
 */
export class HttpEvidenceClient implements EvidenceClient {
  readonly source = "http" as const;
  readonly fixtureLabel = null;
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  async analyze(marketId: string, metrics: EvidenceBundle["metrics"]): Promise<EvidenceBundle> {
    if (!this.baseUrl) throw new TradingError("EVIDENCE_NOT_CONFIGURED", "PAIRFI_TS_EVIDENCE_BASE_URL is empty", 500);
    const url = new URL(`/api/evidence/markets/${encodeURIComponent(marketId)}`, this.baseUrl.endsWith("/") ? this.baseUrl : `${this.baseUrl}/`);
    let response: Response;
    try {
      response = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(8_000) });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new TradingError("EVIDENCE_UNAVAILABLE", `Evidence Engine request failed: ${message}`, 503);
    }
    if (!response.ok) {
      throw new TradingError(
        "EVIDENCE_UNAVAILABLE",
        `Evidence Engine GET /api/evidence/markets/${marketId} returned ${response.status}. The main DApp does not publish this route yet, and fixture fallback is disabled.`,
        503,
      );
    }
    const body = (await response.json()) as Partial<EvidenceBundle>;
    return {
      marketId,
      generatedAt: body.generatedAt ?? new Date().toISOString(),
      source: "http",
      fixtureLabel: null,
      metrics: body.metrics ?? metrics,
      signals: body.signals ?? [],
      citations: body.citations ?? [],
      riskNotes: body.riskNotes ?? [],
    };
  }
}
