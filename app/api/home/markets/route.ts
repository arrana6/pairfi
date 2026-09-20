import type { NextRequest } from "next/server";
import { error, json } from "@/lib/api/serialize";
import { listHomeMarkets } from "@/lib/home/markets";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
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
  } catch (e) {
    return error(e instanceof Error ? e.message : "Failed to load markets", 503);
  }
}
