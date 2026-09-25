import { withNativeApi } from "@/lib/native-api";
import { serviceNarratives } from "@/lib/data/service";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Narrative index = liquidity-weighted average 24h return of member markets. */
async function localGET() {
  return json(await serviceNarratives());
}

export const GET = withNativeApi(localGET);
