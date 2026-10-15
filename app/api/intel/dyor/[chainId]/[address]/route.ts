import { assertNoInvestmentAdvice } from "@/lib/intel/policy";
import { parseReportRequest, reportErrorResponse } from "@/lib/intel/report-contract";
import { readRemoteDyorReport } from "@/lib/intel/remote-report";
import { dyorFormat, parseLegacyDyorRequest } from "@/lib/intel/legacy-dyor-contract";
import { readRemoteLegacyDyor } from "@/lib/intel/remote-legacy-dyor";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ chainId: string; address: string }> }) {
  try {
    const { chainId, address } = await params;
    const url = new URL(req.url);
    const report = dyorFormat(url.searchParams) === "ask-v1"
      ? await readRemoteDyorReport(parseReportRequest(chainId, address, url.searchParams), url.host)
      : await readRemoteLegacyDyor(parseLegacyDyorRequest(chainId, address, url.searchParams), url.host);
    assertNoInvestmentAdvice(report);
    return Response.json(report, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return reportErrorResponse(error); }
}
