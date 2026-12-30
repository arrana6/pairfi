import { withPublicData } from "@/lib/public-data/response";
import { withNativeApi } from "@/lib/native-api";
import { serviceGetMarket } from "@/lib/data/service";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

async function localGET(_req: Request, { params }: { params: Promise<{ pairId: string }> }) {
  const { pairId } = await params;
  try {
    const result = await serviceGetMarket(pairId);
    if (!result) return Response.json({ error: "Market not found", code: "ENTITY_NOT_FOUND", identity: `/api/markets/${pairId}` }, { status: 404 });
    return json(withPublicData(result, `Native market ${pairId}`));
  } catch (e) {
    return error(e instanceof Error ? e.message : "Failed to load market", 503);
  }
}

export const GET = withNativeApi(localGET);
