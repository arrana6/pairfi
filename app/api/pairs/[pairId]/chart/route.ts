import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { serviceChart } from "@/lib/data/service";
import { error, intParam, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/**
 * GET /api/pairs/:id/chart?bucket=5m&limit=400
 * Snapshot series (line / FDV / volume) plus trade-only OHLCV for candlesticks.
 */
async function localGET(req: NextRequest, { params }: { params: Promise<{ pairId: string }> }) {
  const { pairId } = await params;
  const sp = req.nextUrl.searchParams;
  const bucket = sp.get("bucket") ?? "5m";
  const limit = intParam(sp.get("limit"), 300, 2000);
  const result = await serviceChart(pairId, bucket, limit);
  if ("error" in result) return error(result.error);
  return json(result);
}

export const GET = withNativeApi(localGET);
