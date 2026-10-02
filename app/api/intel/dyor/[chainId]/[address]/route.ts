import { agentsApiConfigured, proxyAgentsApi } from "@/lib/agents/live/api-proxy";
import { error, isAddress, json } from "@/lib/api/serialize";
import { gatherDyorReport } from "@/lib/intel/aggregator";
import { loadDyorBundle } from "@/lib/intel/loader";
import { parseWindowId } from "@/lib/intel/math";
import { assertNoInvestmentAdvice } from "@/lib/intel/policy";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ chainId: string; address: string }> }) {
  if (agentsApiConfigured()) return proxyAgentsApi(req);
  const { chainId: chainParam, address } = await params;
  const chainId = Number(chainParam);
  if (!Number.isInteger(chainId) || chainId <= 0) return error("Invalid chainId");
  if (!isAddress(address)) return error("Invalid address");
  const url = new URL(req.url);
  const window = parseWindowId(url.searchParams.get("window"));
  const marketKey = url.searchParams.get("marketKey");
  const enableNetwork = url.searchParams.get("external") !== "0";
  try {
    const bundle = await loadDyorBundle({ chainId, tokenAddress: address, marketKey });
    const report = await gatherDyorReport({
      bundle,
      window,
      marketKey,
      enableNetwork,
    });
    assertNoInvestmentAdvice(report);
    return json(report);
  } catch (e) {
    return error(e instanceof Error ? e.message : "Failed to load DYOR intelligence", 503);
  }
}
