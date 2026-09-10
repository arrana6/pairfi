import type { NextRequest } from "next/server";
import { serviceTrades } from "@/lib/data/service";
import { intParam, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ pairId: string }> }) {
  const { pairId } = await params;
  const limit = intParam(req.nextUrl.searchParams.get("limit"), 50, 500);
  return json(await serviceTrades(pairId, limit));
}
