import type { NextRequest } from "next/server";
import { serviceChart } from "@/lib/data/service";
import { error, intParam, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/**
 * GET /api/pairs/:id/chart?bucket=1h&limit=300
 * Returns OHLC in quote terms plus USD close, market cap, liquidity and volume per bucket.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ pairId: string }> }) {
  const { pairId } = await params;
  const sp = req.nextUrl.searchParams;
  const bucket = sp.get("bucket") ?? "1h";
  const limit = intParam(sp.get("limit"), 300, 2000);
  const result = await serviceChart(pairId, bucket, limit);
  if ("error" in result) return error(result.error);
  return json(result);
}
