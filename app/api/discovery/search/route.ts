import type { NextRequest } from "next/server";
import { error, json } from "@/lib/api/serialize";
import { withPublicRateLimit } from "@/lib/http/public-rate-limit";
import { trustedClientIdentity } from "@/lib/http/client-identity";
import { configuredContractSearchReader } from "@/lib/discovery/ca-search-integration";
import { searchDiscoveryApi } from "@/lib/discovery/queries";
import { discoveryFailure } from "@/lib/discovery/remote";

export const dynamic = "force-dynamic";

async function publicGET(req: NextRequest) {
  const values = req.nextUrl.searchParams.getAll("q");
  if (values.length > 1) return error("Invalid discovery request", 400, undefined, "invalid_request");
  const q = (values[0] ?? "").trim();
  // A blank query is an empty result, not a failed read.
  if (q.length < 1) return json({ markets: [], assets: [] });
  try {
    // No matches and invalid-address results resolve here as HTTP 200.
    // oracleRead / database failures throw and must not look like count 0.
    return json(await searchDiscoveryApi(q, undefined, {
      reader: configuredContractSearchReader(),
      clientId: trustedClientIdentity(req),
    }));
  } catch (e) {
    const failure = discoveryFailure(e, "Discovery search unavailable");
    return error(failure.message, 503);
  }
}

export const GET = withPublicRateLimit("discovery", publicGET);
