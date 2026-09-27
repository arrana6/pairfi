import { withNativeApi } from "@/lib/native-api";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { adminRoute } from "@/lib/admin/route";
import { audit } from "@/lib/admin/auth";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

const schema = z.object({
  action: z.enum(["hide", "unhide", "flag", "unflag", "narratives"]),
  note: z.string().max(300).optional(),
  narratives: z.array(z.string()).optional(),
});

/**
 * Discovery-level controls. These change what the frontend shows; they do NOT stop on-chain trading.
 * On-chain pauses go through PairRegistry.pauseMarket from the admin's wallet and are logged separately.
 */
const localPOST = adminRoute(["RISK_MANAGER", "OPERATIONS"], async (admin, req, ctx: { params: Promise<{ pairId: string }> }) => {
  const { pairId } = await ctx.params;
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return error("Invalid request", 400, body.error.flatten());
  const id = pairId.toLowerCase();
  const pair = await prisma.pair.findUnique({ where: { pairId: id } });
  if (!pair) return error("Market not found", 404);

  const { action, note, narratives } = body.data;
  if (action === "narratives") {
    await prisma.pairNarrative.deleteMany({ where: { pairId: id } });
    for (const slug of narratives ?? []) {
      await prisma.pairNarrative.upsert({ where: { pairId_narrativeSlug: { pairId: id, narrativeSlug: slug } }, create: { pairId: id, narrativeSlug: slug }, update: {} });
    }
    await audit(admin, "MARKET_NARRATIVES", { target: id, newValue: (narratives ?? []).join(",") });
    return json({ ok: true });
  }

  const data =
    action === "hide" ? { hidden: true } : action === "unhide" ? { hidden: false } : action === "flag" ? { flagged: true, flagNote: note ?? null } : { flagged: false, flagNote: null };
  const updated = await prisma.pair.update({ where: { pairId: id }, data });
  await audit(admin, `MARKET_${action.toUpperCase()}`, {
    target: id,
    oldValue: JSON.stringify({ hidden: pair.hidden, flagged: pair.flagged, flagNote: pair.flagNote }),
    newValue: JSON.stringify({ hidden: updated.hidden, flagged: updated.flagged, flagNote: updated.flagNote }),
  });
  return json({ ok: true, pair: { hidden: updated.hidden, flagged: updated.flagged, flagNote: updated.flagNote } });
});

export const POST = withNativeApi(localPOST);
