import { withPublicData } from "@/lib/public-data/response";
import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { serviceAssets } from "@/lib/data/service";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/**
 * Quote assets from DEXOMO's on-chain Asset Registry (demo / testnet / source=registry|launch).
 * Live DEX discovery is never used for Launch. source=registry always reads the registry.
 */
async function localGET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  try { return json(withPublicData(await serviceAssets(sp.get("status"), sp.get("type"), sp.get("source")), "Registered quote assets")); }
  catch { return error("Quote assets are temporarily unavailable. Please try again.", 503); }
}

export const GET = withNativeApi(localGET);
