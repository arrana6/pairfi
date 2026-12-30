import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { serviceSearch } from "@/lib/data/service";
import { PUBLIC_COPY } from "@/lib/home/public-copy";
import { discoveryOnlySearch, mergeDiscoverySearch } from "@/lib/home/search";
import { dataMode } from "@/lib/data/mode";
import type { SearchPayload } from "@/lib/data/types";
import { activeChain } from "@/lib/chain/config";
import { json, error } from "@/lib/api/serialize";
import { trustedClientIdentity } from "@/lib/http/client-identity";

export const dynamic = "force-dynamic";

/** Native DEXOMO search. Discovery hits are added afterwards and do not replace these rows. */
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

const readNativeSearch = withNativeApi(localGET);

function searchMeta(warning?: string): SearchPayload["meta"] {
  return {
    mode: dataMode(),
    sources: [],
    generatedAt: new Date().toISOString(),
    warnings: warning ? [warning] : [],
    chainId: activeChain.id,
  };
}

function nativePayload(value: unknown): { payload: SearchPayload; warning?: string } | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Partial<SearchPayload> & { warning?: string };
  if (!Array.isArray(body.markets)) return null;
  return {
    warning: typeof body.warning === "string" ? body.warning : undefined,
    payload: {
      markets: body.markets,
      assets: Array.isArray(body.assets) ? body.assets : [],
      tokens: Array.isArray(body.tokens) ? body.tokens : [],
      narratives: Array.isArray(body.narratives) ? body.narratives : [],
      creators: Array.isArray(body.creators) ? body.creators : [],
      meta: body.meta ?? searchMeta(),
    },
  };
}

/**
 * Public search.
 * - default: DEXOMO native results + Robinhood Discovery (4663) via mergeDiscoverySearch
 * - scope=terminal: Discovery-only (4663). Used by GlobalSearch on / and /discovery*, and by the
 *   terminal board, so native 46630 never mixes onto the terminal surface.
 */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 150);
  const scope = (req.nextUrl.searchParams.get("scope") ?? "").trim().toLowerCase();
  const clientId = trustedClientIdentity(req);

  if (scope === "terminal") {
    if (q.length < 1) {
      return json({ markets: [], assets: [], tokens: [], narratives: [], creators: [], meta: searchMeta() });
    }
    try {
      const merged = await discoveryOnlySearch(q, { discovery: { clientId } });
      return json({ ...merged, meta: merged.meta ?? searchMeta() });
    } catch {
      return error("Robinhood search is unavailable.", 503);
    }
  }

  const native = await readNativeSearch(req);
  if (q.length < 1) return native;

  const parsed = native.ok ? nativePayload(await native.json().catch(() => null)) : null;
  const nativeWarning = parsed?.warning;
  const unavailable = native.ok ? undefined : PUBLIC_COPY.nativeUnavailable;
  const base: SearchPayload = parsed?.payload ?? {
    markets: [],
    assets: [],
    tokens: [],
    narratives: [],
    creators: [],
    meta: searchMeta(unavailable),
  };

  try {
    const merged = await mergeDiscoverySearch(base, q, { requireDiscovery: true, discovery: { clientId } });
    const warning = [nativeWarning, unavailable].filter(Boolean).join(" ");
    const hasDiscovery = merged.markets.some((market) => market.source === "discovery")
      || (merged.tokens ?? []).some((token) => token.source === "discovery")
      || merged.identity != null;
    if (!native.ok && !hasDiscovery) return error(PUBLIC_COPY.nativeUnavailable, native.status || 503);
    return json({ ...merged, ...(warning ? { warning } : {}) });
  } catch {
    if (parsed) return json({ ...base, warning: [nativeWarning, "Robinhood search is unavailable."].filter(Boolean).join(" ") });
    return error(PUBLIC_COPY.nativeUnavailable, native.status || 503);
  }
}
