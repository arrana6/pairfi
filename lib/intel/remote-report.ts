import { callAgentsApi } from "@/lib/agents/live/api-client";
import { REPORT_TIMEOUT_MS, ReportError, reportPath, validateHostedDyorReport, type ReportRequest, type HostedDyorReport } from "./report-contract";

/** Anonymous public research: no browser authorization, owner, wallet or question is forwarded. */
export async function readRemoteDyorReport(input: ReportRequest, previewHost: string): Promise<HostedDyorReport> {
  const result = await callAgentsApi({ method: "GET", path: reportPath(input), previewHost, timeoutMs: REPORT_TIMEOUT_MS, maxResponseBytes: 2_000_000 });
  if (result.status !== 200) {
    if (result.status === 502) throw new ReportError(502, "INVALID_REPORT");
    if (result.status === 404) throw new ReportError(404, "MARKET_NOT_FOUND");
    if (result.status === 409) throw new ReportError(409, "AMBIGUOUS_MARKET");
    if (result.status === 429) throw new ReportError(429, "RATE_LIMITED");
    if (result.status === 400 && result.body && typeof result.body === "object" && "code" in result.body && result.body.code === "INVALID_IDENTITY") throw new ReportError(400, "INVALID_IDENTITY");
    // The request was already validated here; upstream validation disagreements are contract errors.
    if (result.status === 400 || result.status === 422) throw new ReportError(502, "INVALID_REPORT");
    if (result.status === 503 && result.body && typeof result.body === "object" && "code" in result.body) {
      if (result.body.code === "SOURCE_UNAVAILABLE" || result.body.code === "EVIDENCE_UNAVAILABLE" || result.body.code === "AGENTS_API_NOT_CONFIGURED") {
        throw new ReportError(503, result.body.code);
      }
    }
    throw new ReportError(503, "AGENTS_UNAVAILABLE");
  }
  const serialized = JSON.stringify(result.body);
  const bearer = process.env.PAIRFI_AGENTS_API_TOKEN;
  if (bearer && serialized.includes(bearer)) throw new ReportError(502, "INVALID_REPORT");
  const report = validateHostedDyorReport(result.body, input);
  if (report.status === "unavailable") throw new ReportError(503, "EVIDENCE_UNAVAILABLE");
  return report;
}
