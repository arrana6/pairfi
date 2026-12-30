import { withNativeApi } from "@/lib/native-api";
import { serviceCategories } from "@/lib/data/service";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

async function localGET() {
  try {
    return json(await serviceCategories());
  } catch {
    return error("Categories are temporarily unavailable", 503);
  }
}

export const GET = withNativeApi(localGET);
