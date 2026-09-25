import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { error, json } from "@/lib/api/serialize";
import { listHomeMarkets } from "@/lib/home/markets";

export const dynamic = "force-dynamic";

async function localGET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  try {
    return json(
      await listHomeMarkets({
        board: sp.get("board") ?? sp.get("filter"),
        venue: sp.get("venue"),
        offset: Number(sp.get("offset") ?? 0),
        limit: Number(sp.get("limit") ?? 25),
      }),
    );
  } catch {
    return error("Markets are temporarily unavailable. Please try again.", 503);
  }
}

export const GET = withNativeApi(localGET);
