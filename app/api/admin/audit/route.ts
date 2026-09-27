import { withNativeApi } from "@/lib/native-api";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { adminRoute } from "@/lib/admin/route";
import { audit } from "@/lib/admin/auth";
import { error, intParam, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

const localGET = adminRoute(undefined, async (_a, req) => {
  const sp = new URL(req.url).searchParams;
  const limit = intParam(sp.get("limit"), 100, 500);
  const wallet = sp.get("wallet")?.toLowerCase();
  const actions = await prisma.adminAction.findMany({ where: wallet ? { wallet } : undefined, orderBy: { createdAt: "desc" }, take: limit, include: { user: { select: { label: true } } } });
  return json({ actions });
});

const schema = z.object({
  action: z.string().min(2).max(64),
  target: z.string().max(200).optional(),
  oldValue: z.string().max(2000).optional(),
  newValue: z.string().max(2000).optional(),
  txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional(),
});

/** Record an on-chain admin action that was executed from the portal with the admin's own wallet. */
const localPOST = adminRoute(undefined, async (admin, req) => {
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return error("Invalid request", 400, body.error.flatten());
  const entry = await audit(admin, body.data.action, body.data);
  return json({ entry });
});

export const GET = withNativeApi(localGET);
export const POST = withNativeApi(localPOST);
