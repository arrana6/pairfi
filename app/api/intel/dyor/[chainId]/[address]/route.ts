import { assertNoInvestmentAdvice } from "@/lib/intel/policy";
import { parseReportRequest, reportErrorResponse } from "@/lib/intel/report-contract";
import { readRemoteDyorReport } from "@/lib/intel/remote-report";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ chainId: string; address: string }> }) {
  try {
    const { chainId, address } = await params;
    const url = new URL(req.url);
    const report = await readRemoteDyorReport(parseReportRequest(chainId, address, url.searchParams), url.host);
    assertNoInvestmentAdvice(report);
    return Response.json(report, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return reportErrorResponse(error); }
}
