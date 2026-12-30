import { buildAskContext, composeAskDraft, detectAskWindow } from "@/lib/intel/ask";
import { assertNoInvestmentAdvice } from "@/lib/intel/policy";
import { parseReportRequest, ReportError, reportErrorResponse, validateQuestion } from "@/lib/intel/report-contract";
import { readRemoteDyorReport } from "@/lib/intel/remote-report";
import { takePublicRateLimit } from "@/lib/http/public-rate-limit";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ chainId: string; address: string }> }) {
  const limited = await takePublicRateLimit(req, "ask");
  if (limited) return limited;
  try {
    const { chainId, address } = await params;
    const url = new URL(req.url);
    const question = validateQuestion(url.searchParams.get("q"));
    const input = parseReportRequest(chainId, address, url.searchParams, detectAskWindow(question));
    const report = await readRemoteDyorReport(input, url.host);
    const context = buildAskContext({ report, question, window: input.window });
    if (!context.facts.length) throw new ReportError(503, "EVIDENCE_UNAVAILABLE");
    const draft = composeAskDraft(context);
    assertNoInvestmentAdvice({ context, draft });
    return Response.json({ schemaVersion: report.schemaVersion, status: report.status, generatedAt: report.generatedAt, context, draft }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return reportErrorResponse(error); }
}
