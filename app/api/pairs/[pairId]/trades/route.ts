import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { serviceTrades } from "@/lib/data/service";
import { error, intParam, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

async function localGET(req: NextRequest, { params }: { params: Promise<{ pairId: string }> }) {
  try {
    const { pairId } = await params;
    const limit = intParam(req.nextUrl.searchParams.get("limit"), 50, 500);
    return json(await serviceTrades(pairId, limit));
  } catch {
    return error("Data is temporarily unavailable", 503, undefined, "UPSTREAM_UNAVAILABLE");
  }
}

export const GET = withNativeApi(localGET);
