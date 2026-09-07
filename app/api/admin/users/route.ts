import { z } from "zod";
import { prisma } from "@/lib/db";
import { adminRoute } from "@/lib/admin/route";
import { audit } from "@/lib/admin/auth";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

export const GET = adminRoute(undefined, async () => {
  const users = await prisma.adminUser.findMany({ orderBy: { createdAt: "asc" }, include: { _count: { select: { actions: true, sessions: true } } } });
  return json({ users });
});

const schema = z.object({
  wallet: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  label: z.string().max(60).optional(),
  roles: z.array(z.enum(["SUPER_ADMIN", "OPERATIONS", "ASSET_MANAGER", "RISK_MANAGER", "TREASURY_MANAGER", "ANALYST", "SUPPORT"])).min(1),
  active: z.boolean().optional(),
});

/** Portal access management. Only SUPER_ADMIN may change portal roles; on-chain roles are managed separately. */
export const POST = adminRoute(["SUPER_ADMIN"], async (admin, req) => {
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return error("Invalid request", 400, body.error.flatten());
  const wallet = body.data.wallet.toLowerCase();
  const before = await prisma.adminUser.findUnique({ where: { wallet } });
  if (wallet === admin.wallet.toLowerCase() && body.data.active === false) return error("You cannot deactivate yourself");
  const user = await prisma.adminUser.upsert({
    where: { wallet },
    create: { wallet, label: body.data.label, roles: body.data.roles, active: body.data.active ?? true },
    update: { label: body.data.label, roles: body.data.roles, active: body.data.active ?? true },
  });
  await audit(admin, before ? "ADMIN_USER_UPDATED" : "ADMIN_USER_CREATED", {
    target: wallet,
    oldValue: before ? JSON.stringify({ roles: before.roles, active: before.active }) : undefined,
    newValue: JSON.stringify({ roles: user.roles, active: user.active }),
  });
  return json({ user });
});
