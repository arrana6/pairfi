import { assertNoInvestmentAdvice } from "@/lib/intel/policy";
import { parseReportRequest, reportErrorResponse } from "@/lib/intel/report-contract";
import { readRemoteDyorReport } from "@/lib/intel/remote-report";
import { dyorFormat, parseLegacyDyorRequest } from "@/lib/intel/legacy-dyor-contract";
import { readRemoteLegacyDyor } from "@/lib/intel/remote-legacy-dyor";
import { buildResearchPassport, RESEARCH_PASSPORT_VERSION } from "@/lib/intel/research-passport";
import { takePublicRateLimit } from "@/lib/http/public-rate-limit";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ chainId: string; address: string }> }) {
  try {
    const { chainId, address } = await params;
    const url = new URL(req.url);
    const formats = url.searchParams.getAll("format");
    if (formats.length === 1 && formats[0] === RESEARCH_PASSPORT_VERSION) {
      // Research Passport: derived locally from the validated ask-v1 report; no new upstream contract.
      const limited = await takePublicRateLimit(req, "research");
      if (limited) return limited;
      const selectors = new URLSearchParams(url.searchParams);
      selectors.delete("format");
      const report = await readRemoteDyorReport(parseReportRequest(chainId, address, selectors), url.host);
      const passport = buildResearchPassport(report);
      assertNoInvestmentAdvice(passport);
      return Response.json(passport, { headers: { "Cache-Control": "no-store" } });
    }
    const limited = await takePublicRateLimit(req, "dyor");
    if (limited) return limited;
    const report = dyorFormat(url.searchParams) === "ask-v1"
      ? await readRemoteDyorReport(parseReportRequest(chainId, address, url.searchParams), url.host)
      : await readRemoteLegacyDyor(parseLegacyDyorRequest(chainId, address, url.searchParams), url.host);
    assertNoInvestmentAdvice(report);
    return Response.json(report, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return reportErrorResponse(error); }
}
