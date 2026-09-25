import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { serviceHolders } from "@/lib/data/service";
import { error, intParam, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

async function localGET(req: NextRequest, { params }: { params: Promise<{ pairId: string }> }) {
  const { pairId } = await params;
  const limit = intParam(req.nextUrl.searchParams.get("limit"), 50, 500);
  const result = await serviceHolders(pairId, limit);
  if ("error" in result) return error(result.error, result.status);
  return json(result);
}

export const GET = withNativeApi(localGET);
