import { hostedNativeUnavailableResponse, nativeApiProxyConfigured } from "@/lib/native-api";
import { hostedEnvironment } from "@/lib/server/hosted-environment";
import type { NextRequest } from "next/server";
import { error, json } from "@/lib/api/serialize";
import { buildCompareResult, parseCompareQuery } from "@/lib/markets/integration";
import { loadExternalComparison, loadNativeComparison } from "@/lib/markets/compare-load";

export const dynamic = "force-dynamic";

/** Compare up to four markets. `ids` are DEXOMO pair ids. `markets` are chain:venue:id keys. */
async function localGET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const parsed = parseCompareQuery({
    ids: sp.get("ids"),
    a: sp.get("a"),
    b: sp.get("b"),
    markets: sp.get("markets"),
  });
  if (!parsed.ok) return error(parsed.message);
  const body = await buildCompareResult(parsed.identities, {
    native: (pairId) => loadNativeComparison(pairId, new URL(req.url).host),
    external: loadExternalComparison,
  });
  return json(body);
}

export async function GET(req: NextRequest) {
  if (hostedEnvironment() && !nativeApiProxyConfigured()) return hostedNativeUnavailableResponse();
  return localGET(req);
}
