import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { serviceCompare } from "@/lib/data/service";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Compare up to four pairs: GET /api/compare?ids=0x..,0x.. */
async function localGET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("ids") ?? req.nextUrl.searchParams.get("a") ?? "";
  const extra = req.nextUrl.searchParams.get("b");
  const ids = [...raw.split(","), extra].filter((v): v is string => Boolean(v && v.trim()));
  if (!ids.length) return error("Provide ids (comma-separated pair addresses)");
  try {
    return json(await serviceCompare(ids));
  } catch {
    return error("Compare is temporarily unavailable", 503);
  }
}

export const GET = withNativeApi(localGET);
