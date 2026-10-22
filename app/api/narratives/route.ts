import { withNativeApi } from "@/lib/native-api";
import { serviceNarratives } from "@/lib/data/service";
import { prisma } from "@/lib/db";
import { isLiveData } from "@/lib/data/mode";
import { NARRATIVE_DEFS } from "@/lib/data/classify";
import { json, error } from "@/lib/api/serialize";
import { withPublicData } from "@/lib/public-data/response";
export const dynamic = "force-dynamic";
async function localGET(req: Request) {
  try {
    const slug = new URL(req.url).searchParams.get("lookup");
    if (slug !== null) {
      if (!/^[a-z0-9-]{1,100}$/.test(slug)) return error("Invalid narrative query", 400, undefined, "INVALID_QUERY");
      const entity = isLiveData() ? NARRATIVE_DEFS.find(n => n.slug === slug) ?? null : await prisma.narrative.findUnique({ where: { slug }, select: { slug: true, name: true } });
      return json({ authoritative: true, entity });
    }
    return json(withPublicData(await serviceNarratives(), "Narrative registry and member metrics", ["Volume, liquidity and index values cover only members with observed data; see each narrative's per-metric coverage. Top markets are a bounded display sample."]));
  } catch { return error("Narrative data is temporarily unavailable", 503, undefined, "UPSTREAM_UNAVAILABLE"); }
}
export const GET = withNativeApi(localGET);
