import { withPublicData } from "@/lib/public-data/response";
import { withNativeApi } from "@/lib/native-api";
import { serviceStats } from "@/lib/data/service";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Home page payload: protocol totals plus discovery lists. */
async function localGET() {
  try {
    return json(withPublicData(await serviceStats(), "Protocol aggregates"));
  } catch (e) {
    return error(e instanceof Error ? e.message : "Failed to load stats", 503);
  }
}

export const GET = withNativeApi(localGET);
