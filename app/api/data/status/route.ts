import { withNativeApi } from "@/lib/native-api";
import { serviceLiveStatus } from "@/lib/data/service";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Provider health for live mode (no secrets). */
async function localGET() {
  return json(await serviceLiveStatus());
}

export const GET = withNativeApi(localGET);
