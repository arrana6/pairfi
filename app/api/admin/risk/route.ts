import { withNativeApi } from "@/lib/native-api";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { adminRoute } from "@/lib/admin/route";
import { audit } from "@/lib/admin/auth";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

const localGET = adminRoute(undefined, async (_a, req) => {
  const sp = new URL(req.url).searchParams;
  const status = sp.get("status");
  const alerts = await prisma.riskAlert.findMany({
    where: status ? { status: status as never } : undefined,
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { pair: { include: { base: true, quote: true } }, assetRel: true },
  });
  return json({
    alerts: alerts.map((a) => ({
      ...a,
      pair: a.pair ? { pairId: a.pair.pairId, symbol: `${a.pair.base.symbol} / ${a.pair.quote.symbol}`, status: a.pair.status, liquidityUsd: a.pair.liquidityUsd, volume24hUsd: a.pair.volume24hUsd } : null,
      assetRel: a.assetRel ? { address: a.assetRel.address, symbol: a.assetRel.symbol, oracleStatus: a.assetRel.oracleStatus } : null,
    })),
  });
});

const schema = z.object({ id: z.string().uuid(), status: z.enum(["OPEN", "REVIEW", "RESOLVED", "DISMISSED"]) });

const localPATCH = adminRoute(["RISK_MANAGER"], async (admin, req) => {
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return error("Invalid request", 400, body.error.flatten());
  const before = await prisma.riskAlert.findUnique({ where: { id: body.data.id } });
  if (!before) return error("Alert not found", 404);
  const after = await prisma.riskAlert.update({
    where: { id: body.data.id },
    data: { status: body.data.status, resolvedAt: ["RESOLVED", "DISMISSED"].includes(body.data.status) ? new Date() : null, resolvedBy: admin.wallet.toLowerCase() },
  });
  await audit(admin, "RISK_ALERT_STATUS", { target: body.data.id, oldValue: before.status, newValue: after.status });
  return json({ alert: after });
});

export const GET = withNativeApi(localGET);
export const PATCH = withNativeApi(localPATCH);
