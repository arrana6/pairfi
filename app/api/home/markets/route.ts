import { nativeApiProxyConfigured, withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { error, json } from "@/lib/api/serialize";
import { listPublicNativeMarkets, PUBLIC_COPY, type NativeHomeDisplaySource } from "@/lib/home/native-public";
import { fillFromMarketSummaries } from "@/lib/home/native-display";

export const dynamic = "force-dynamic";

/** Public V1 lists PairFi-launched markets only. External discovery stays on its own routes. */
async function localGET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  try {
    return json(
      await listPublicNativeMarkets({
        offset: Number(sp.get("offset") ?? 0),
        limit: Number(sp.get("limit") ?? 25),
      }),
    );
  } catch {
    return error(PUBLIC_COPY.nativeUnavailable, 503);
  }
}

const proxiedGET = withNativeApi(localGET);

type HomeRow = NativeHomeDisplaySource & { id?: string; source?: string };

export async function GET(req: NextRequest) {
  const response = await proxiedGET(req);
  if (!nativeApiProxyConfigured() || response.status !== 200) return response;
  const data = await response.clone().json().catch(() => null);
  if (!data || !Array.isArray(data.markets)) return response;
  // Same host the native proxy already presented. A forwarded host can differ and would be rejected.
  const markets = await fillFromMarketSummaries(data.markets as HomeRow[], new URL(req.url).host);
  return json({ ...data, markets });
}
