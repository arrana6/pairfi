import { withNativeApi } from "@/lib/native-api";
import { adminRoute } from "@/lib/admin/route";
import { listMarkets, type MarketSort } from "@/lib/api/markets";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

const localGET = adminRoute(undefined, async (_admin, req) => {
  const sp = new URL(req.url).searchParams;
  const markets = await listMarkets({
    includeHidden: true,
    q: sp.get("q") ?? undefined,
    status: sp.get("status") ?? undefined,
    quote: sp.get("quote") ?? undefined,
    sort: (sp.get("sort") as MarketSort) ?? "volume",
  });
  return json({ markets });
});

export const GET = withNativeApi(localGET);
