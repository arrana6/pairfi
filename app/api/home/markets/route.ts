import { nativeApiProxyConfigured, readNativeJson, withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { error, json } from "@/lib/api/serialize";
import { mergeNativeHomeDisplay, nativeHomeRowNeedsSummary, listPublicNativeMarkets, PUBLIC_COPY, type NativeHomeDisplaySource } from "@/lib/home/native-public";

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

/** The live native list omits status and leaves 24h unset. Fill both from the market summary. */
async function fillFromMarketSummaries(markets: HomeRow[], previewHost: string): Promise<HomeRow[]> {
  const queue = markets.map((row, index) => ({ row, index })).filter(({ row }) => row.source === "pairfi" && nativeHomeRowNeedsSummary(row));
  const out = markets.slice();
  let cursor = 0;
  async function worker() {
    while (cursor < queue.length) {
      const job = queue[cursor++];
      const pairId = String(job.row.id ?? "").slice("pairfi:".length);
      if (!/^0x[0-9a-fA-F]{64}$/.test(pairId)) continue;
      const body = await readNativeJson(`/api/markets/${pairId}`, previewHost);
      const market = body && typeof body === "object" && "market" in body ? (body as { market?: { status?: string | null; change24h?: number | null } }).market ?? null : null;
      out[job.index] = mergeNativeHomeDisplay(job.row, market);
    }
  }
  await Promise.all(Array.from({ length: Math.min(2, queue.length) }, () => worker()));
  return out;
}

export async function GET(req: NextRequest) {
  const response = await proxiedGET(req);
  if (!nativeApiProxyConfigured() || response.status !== 200) return response;
  const data = await response.clone().json().catch(() => null);
  if (!data || !Array.isArray(data.markets)) return response;
  // Same host the native proxy already presented. A forwarded host can differ and would be rejected.
  const markets = await fillFromMarketSummaries(data.markets as HomeRow[], new URL(req.url).host);
  return json({ ...data, markets });
}
