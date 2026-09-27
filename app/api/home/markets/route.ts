import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { error, json } from "@/lib/api/serialize";
import { listPublicNativeMarkets, PUBLIC_COPY } from "@/lib/home/native-public";

export const dynamic = "force-dynamic";

/** Public V1 lists PairFi-launched markets only. External discovery stays on its own routes. */
async function localGET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  try {
    return json(
      await listPublicNativeMarkets({
        offset: Number(sp.get("offset") ?? 0),
        limit: Number(sp.get("limit") ?? 25),
      }),
    );
  } catch {
    return error(PUBLIC_COPY.nativeUnavailable, 503);
  }
}

export const GET = withNativeApi(localGET);
