import { agentsPreviewHost } from "@/lib/agents/live/service";
import { parseReportRequest, type ReportRequest } from "@/lib/intel/report-contract";
import { buildHostedDyorReport } from "./report";

/** Legacy entry point uses the canonical public report; no address-only Native substitution. */
export async function buildAgentsDyorReport(input: { chainId: number; token: string; request?: ReportRequest }) {
  const request = input.request ?? parseReportRequest(String(input.chainId), input.token, new URLSearchParams());
  return buildHostedDyorReport(request, agentsPreviewHost.getStore() ?? "");
}
