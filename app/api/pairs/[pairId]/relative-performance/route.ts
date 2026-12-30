import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { serviceRelative } from "@/lib/data/service";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

async function localGET(req: NextRequest, { params }: { params: Promise<{ pairId: string }> }) {
  try {
    const { pairId } = await params;
    const period = req.nextUrl.searchParams.get("period") ?? "24h";
    const result = await serviceRelative(pairId, period);
    if ("error" in result) return error(result.error);
    return json(result);
  } catch {
    return error("Data is temporarily unavailable", 503, undefined, "UPSTREAM_UNAVAILABLE");
  }
}

export const GET = withNativeApi(localGET);
