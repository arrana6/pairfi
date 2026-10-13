import type { NextRequest } from "next/server";
import { error, json } from "@/lib/api/serialize";
import { listHomeMarkets } from "@/lib/home/markets";

export const dynamic = "force-dynamic";

/** Chainwide Terminal board. Reuses the existing native + discovery ranking. */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  try {
    return json(
      await listHomeMarkets({
        board: sp.get("board"),
        venue: sp.get("venue"),
        offset: Number(sp.get("offset") ?? 0),
        limit: Number(sp.get("limit") ?? 25),
        previewHost: new URL(req.url).host,
      }),
    );
  } catch {
    return error("Terminal markets are unavailable.", 503);
  }
}
