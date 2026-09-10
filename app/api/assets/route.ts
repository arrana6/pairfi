import type { NextRequest } from "next/server";
import { serviceAssets } from "@/lib/data/service";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Quote assets from the on-chain registry (demo) or live Robinhood quote tokens (live). */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  return json(await serviceAssets(sp.get("status"), sp.get("type")));
}
