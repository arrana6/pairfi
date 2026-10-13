import type { NextRequest } from "next/server";
import { error, json } from "@/lib/api/serialize";
import { listHomeMarkets } from "@/lib/home/markets";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Sequential ranked boards need at most 4.5s Native + 4.8s Discovery, plus
// framework/serialization overhead. The first All page uses parallel budgets.
export const maxDuration = 15;
const headers = { "Cache-Control": "no-store" };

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
      { headers },
    );
  } catch {
    const response = error("Terminal markets are unavailable.", 503);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
