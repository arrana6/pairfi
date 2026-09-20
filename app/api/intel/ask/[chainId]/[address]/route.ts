import { error, isAddress, json } from "@/lib/api/serialize";
import { gatherDyorReport } from "@/lib/intel/aggregator";
import { buildAskContext, composeAskDraft, detectAskWindow } from "@/lib/intel/ask";
import { loadDyorBundle } from "@/lib/intel/loader";
import { parseWindowId } from "@/lib/intel/math";
import { assertNoInvestmentAdvice } from "@/lib/intel/policy";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ chainId: string; address: string }> }) {
  const { chainId: chainParam, address } = await params;
  const chainId = Number(chainParam);
  if (!Number.isInteger(chainId) || chainId <= 0) return error("Invalid chainId");
  if (!isAddress(address)) return error("Invalid address");
  const url = new URL(req.url);
  const question = url.searchParams.get("q")?.trim() ?? "";
  if (!question) return error("Query parameter q is required");
  const window = parseWindowId(url.searchParams.get("window") ?? detectAskWindow(question));
  const enableNetwork = url.searchParams.get("external") !== "0";
  try {
    const bundle = await loadDyorBundle({ chainId, tokenAddress: address });
    const report = await gatherDyorReport({ bundle, window, enableNetwork });
    const context = buildAskContext({ report, question, window });
    const draft = composeAskDraft(context);
    const payload = { context, draft };
    assertNoInvestmentAdvice(payload);
    return json(payload);
  } catch (e) {
    return error(e instanceof Error ? e.message : "Failed to build Ask-AI context", 503);
  }
}
