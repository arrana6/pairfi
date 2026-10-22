import { withPublicData } from "@/lib/public-data/response";
import { withNativeApi } from "@/lib/native-api";
import { serviceStats } from "@/lib/data/service";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Home page payload: protocol totals plus discovery lists. */
async function localGET(req: Request) {
  try {
    const analyticsOnly = new URL(req.url).searchParams.get("view") === "analytics";
    return json(withPublicData(await serviceStats({ analyticsOnly }), analyticsOnly ? "Protocol analytics" : "Protocol aggregates"));
  } catch (e) {
    return error(e instanceof Error ? e.message : "Failed to load stats", 503);
  }
}

export const GET = withNativeApi(localGET);
