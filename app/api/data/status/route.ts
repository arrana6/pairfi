import { serviceLiveStatus } from "@/lib/data/service";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Provider health for live mode (no secrets). */
export async function GET() {
  return json(await serviceLiveStatus());
}
