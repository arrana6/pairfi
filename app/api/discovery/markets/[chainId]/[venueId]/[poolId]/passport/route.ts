import { error, json } from "@/lib/api/serialize";
import { getMarketPassport } from "@/lib/discovery/queries";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ chainId: string; venueId: string; poolId: string }> },
) {
  const { chainId, venueId, poolId } = await params;
  const chain = Number(chainId);
  if (!Number.isInteger(chain)) return error("Invalid chainId");
  try {
    const result = await getMarketPassport(chain, venueId, poolId);
    if (!result) return error("Market not found", 404);
    return json(result);
  } catch (e) {
    return error(e instanceof Error ? e.message : "Failed to load pair passport", 503);
  }
}
