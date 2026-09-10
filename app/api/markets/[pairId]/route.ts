import { serviceGetMarket } from "@/lib/data/service";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ pairId: string }> }) {
  const { pairId } = await params;
  try {
    const result = await serviceGetMarket(pairId);
    if (!result) return error("Market not found", 404);
    return json(result);
  } catch (e) {
    return error(e instanceof Error ? e.message : "Failed to load market", 503);
  }
}
