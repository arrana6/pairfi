import { serviceStats } from "@/lib/data/service";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Home page payload: protocol totals plus discovery lists. */
export async function GET() {
  try {
    return json(await serviceStats());
  } catch (e) {
    return error(e instanceof Error ? e.message : "Failed to load stats", 503);
  }
}
