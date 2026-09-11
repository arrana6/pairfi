import type { NextRequest } from "next/server";
import { serviceAssets } from "@/lib/data/service";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Quote assets: indexer/Asset Registry when PAIRFI_DATA_MODE=demo (local + Robinhood Testnet). Live DEX quotes are not used for Launch. */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  return json(await serviceAssets(sp.get("status"), sp.get("type")));
}
