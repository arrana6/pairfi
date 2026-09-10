import type { NextRequest } from "next/server";
import { serviceRelative } from "@/lib/data/service";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ pairId: string }> }) {
  const { pairId } = await params;
  const period = req.nextUrl.searchParams.get("period") ?? "24h";
  const result = await serviceRelative(pairId, period);
  if ("error" in result) return error(result.error);
  return json(result);
}
