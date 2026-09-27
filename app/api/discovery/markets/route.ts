import type { NextRequest } from "next/server";
import { error, json } from "@/lib/api/serialize";
import { listDiscoveryMarkets } from "@/lib/discovery/queries";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  try {
    const result = await listDiscoveryMarkets({
      venue: sp.get("venue"),
      base: sp.get("base"),
      quote: sp.get("quote"),
      q: sp.get("q") ?? sp.get("search"),
      neu: sp.get("new") === "1" || sp.get("sort") === "new",
      limit: Number(sp.get("limit") ?? 50),
      cursor: sp.get("cursor"),
    });
    return json(result);
  } catch (e) {
    return error(e instanceof Error ? e.message : "Failed to load discovery markets", 503);
  }
}
