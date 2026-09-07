import type { NextRequest } from "next/server";
import { normalizedSeries, relativePerformance } from "@/lib/analytics/relative";
import { PERIOD_SECONDS } from "@/lib/analytics/math";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

const PERIODS = [...Object.keys(PERIOD_SECONDS), "launch"];

export async function GET(req: NextRequest, { params }: { params: Promise<{ pairId: string }> }) {
  const { pairId } = await params;
  const period = req.nextUrl.searchParams.get("period") ?? "24h";
  if (!PERIODS.includes(period)) return error(`Unsupported period. Use one of ${PERIODS.join(", ")}`);
  const id = pairId.toLowerCase();
  const [performance, series, all] = await Promise.all([
    relativePerformance(id, period),
    normalizedSeries(id, period),
    Promise.all(PERIODS.map((p) => relativePerformance(id, p))),
  ]);
  return json({ performance, series, periods: all });
}
