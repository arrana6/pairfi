import { serviceNarratives } from "@/lib/data/service";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Narrative index = liquidity-weighted average 24h return of member markets. */
export async function GET() {
  return json(await serviceNarratives());
}
