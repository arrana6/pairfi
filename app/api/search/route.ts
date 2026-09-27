import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { serviceSearch } from "@/lib/data/service";
import { PUBLIC_COPY } from "@/lib/home/public-copy";
import { json, error } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Public V1 search: PairFi token name, symbol, contract, pair, and market id. */
async function localGET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 150);
  if (q.length < 1) return json({ markets: [], assets: [], tokens: [], narratives: [], creators: [] });
  try {
    const result = await serviceSearch(q, { nativeOnly: true });
    return json({
      ...result,
      markets: (result.markets ?? []).filter((m) => m.source !== "discovery" && !String(m.href ?? "").startsWith("/discovery")),
      tokens: (result.tokens ?? []).filter((t) => t.source !== "discovery" && !String(t.href ?? "").startsWith("/discovery")),
      narratives: [],
    });
  } catch {
    return error(PUBLIC_COPY.nativeUnavailable, 503);
  }
}

export const GET = withNativeApi(localGET);
