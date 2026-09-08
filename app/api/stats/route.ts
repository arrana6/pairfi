import { getHomeStats } from "@/lib/api/stats";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Home page payload: protocol totals plus discovery lists. */
export async function GET() {
  return json(await getHomeStats());
}
