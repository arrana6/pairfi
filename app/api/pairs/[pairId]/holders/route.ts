import { withPublicData } from "@/lib/public-data/response";
import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { serviceHolders } from "@/lib/data/service";
import { error, intParam, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

async function localGET(req: NextRequest, { params }: { params: Promise<{ pairId: string }> }) {
  const { pairId } = await params;
  const limit = intParam(req.nextUrl.searchParams.get("limit"), 50, 500);
  try {
  const result = await serviceHolders(pairId, limit);
  if ("error" in result) return error(result.error, result.status);
  return json(withPublicData(result, `Top ${limit} indexed holders · base token of ${pairId}`));
  } catch { return error("Data is temporarily unavailable", 503, undefined, "UPSTREAM_UNAVAILABLE"); }
}

export const GET = withNativeApi(localGET);
