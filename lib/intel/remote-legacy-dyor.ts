import { callAgentsApi } from "@/lib/agents/live/api-client";
import { REPORT_TIMEOUT_MS, ReportError, type ReportRequest } from "./report-contract";
import { validateLegacyDyorReport } from "./legacy-dyor-contract";

/** Public, DB-free compatibility transport. Format is explicit even though legacy is the default. */
export async function readRemoteLegacyDyor(input: ReportRequest, previewHost: string) {
  const query = new URLSearchParams({ format: "legacy", window: input.window, external: input.external ? "1" : "0" });
  if (input.marketKey) query.set("marketKey", input.marketKey);
  const result = await callAgentsApi({ method: "GET", path: `/api/intel/dyor/${input.chainId}/${input.token}?${query}`,
    previewHost, timeoutMs: REPORT_TIMEOUT_MS, maxResponseBytes: 200_000 });
  if (result.status === 404) throw new ReportError(404, "MARKET_NOT_FOUND");
  if (result.status === 400) throw new ReportError(400, "INVALID_IDENTITY");
  if ([422, 502].includes(result.status)) throw new ReportError(502, "INVALID_REPORT");
  if (result.status === 503 && result.body && typeof result.body === "object" && "code" in result.body && result.body.code === "AGENTS_API_NOT_CONFIGURED") {
    throw new ReportError(503, "AGENTS_API_NOT_CONFIGURED");
  }
  if (result.status !== 200) throw new ReportError(503, "AGENTS_UNAVAILABLE");
  const serialized = JSON.stringify(result.body);
  for (const key of ["PAIRFI_AGENTS_API_TOKEN", "PAIRFI_NATIVE_API_TOKEN", "PAIRFI_DISCOVERY_API_TOKEN"]) {
    if (process.env[key] && serialized.includes(process.env[key]!)) throw new ReportError(502, "INVALID_REPORT");
  }
  if (/postgres(?:ql)?:\/\/|Bearer\s/i.test(serialized)) throw new ReportError(502, "INVALID_REPORT");
  return validateLegacyDyorReport(result.body, input);
}
