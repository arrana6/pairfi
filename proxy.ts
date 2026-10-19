import { NextRequest, NextResponse } from "next/server";
import { disabledCapability, narrativeIdentity, statusDocument } from "@/lib/public-data/document-response";
import { GET as market } from "@/app/api/markets/[pairId]/route";
import { GET as narratives } from "@/app/api/narratives/route";

/** Resolve document status before React can stream a 200 shell. No graph/passport reads. */
export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const disabled = disabledCapability(path);
  if (disabled) return statusDocument(503, disabled.title, "This feature is unavailable until its data service is connected.", disabled.parent, "Back to market / asset");
  const pairId = path.match(/^\/pairs\/([^/]+)\/?$/)?.[1];
  if (pairId) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await Promise.race([
        market(new NextRequest(new URL(`/api/markets/${pairId}`, request.url)), { params: Promise.resolve({ pairId }) }),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Lookup timeout")), 9000); }),
      ]);
      if (response.ok) return NextResponse.next();
      const body = await response.json().catch(() => null);
      if (response.status === 404 && body?.code === "ENTITY_NOT_FOUND" && body.identity === `/api/markets/${pairId}`) return statusDocument(404, "Market not found", "This market is not in the Native registry.", "/markets", "Browse markets");
    } catch { /* Existence is unresolved during an outage. */ }
    finally { clearTimeout(timer); }
    return statusDocument(503, "Market data is temporarily unavailable", "We cannot load this market right now.", "/markets", "Browse markets", true);
  }
  const slug = path.match(/^\/narratives\/([^/]+)\/?$/)?.[1];
  if (!slug) return NextResponse.next();
  if (slug === "macro") return NextResponse.redirect(new URL("/narratives/inflation", request.url), 308);
  const result = await narrativeIdentity(slug, async value => {
    const url = new URL("/api/narratives", request.url); url.searchParams.set("lookup", value);
    const response = await narratives(new NextRequest(url));
    if (!response.ok) throw new Error("Registry unavailable");
    return response.json();
  });
  if (result.status === "absent") return statusDocument(404, "Narrative not found", "This narrative is not in the authoritative registry.", "/narratives", "Browse narratives");
  if (result.status === "unavailable") return statusDocument(503, "Narrative data is temporarily unavailable", "We cannot verify this narrative while its registry is unavailable.", "/narratives", "Browse narratives", true);
  const headers = new Headers(request.headers);
  headers.set("x-pairfi-narrative-name", encodeURIComponent(result.name));
  return NextResponse.next({ request: { headers } });
}
export const config = { matcher: ["/pairs/:pairId", "/narratives/:slug", "/assets/:address/graph", "/discovery/assets/:address/graph", "/discovery/markets/:chainId/:venueId/:poolId/passport"] };
