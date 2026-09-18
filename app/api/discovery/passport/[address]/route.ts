import { error, isAddress, json } from "@/lib/api/serialize";
import { getPairPassport } from "@/lib/discovery/queries";
import { discoveryChainId } from "@/lib/discovery/venues";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isAddress(address)) return error("Invalid address");
  try {
    const result = await getPairPassport(discoveryChainId(), address);
    if (!result) return error("Asset not found", 404);
    return json(result);
  } catch (e) {
    return error(e instanceof Error ? e.message : "Failed to load pair passport", 503);
  }
}
