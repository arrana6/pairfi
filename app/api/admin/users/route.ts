import { withNativeApi } from "@/lib/native-api";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { adminRoute } from "@/lib/admin/route";
import { audit } from "@/lib/admin/auth";
import { onChainAdminMembers } from "@/lib/admin/authority.server";
import { permissionsFromChain } from "@/lib/admin/roles";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

const localGET = adminRoute(undefined, async () => {
  const members = await onChainAdminMembers();
  // Only existing on-chain role holders are listed. A missing profile is harmless.
  const metadata = await prisma.adminUser.findMany({ where: { wallet: { in: members.map((m) => m.wallet.toLowerCase()) } }, include: { _count: { select: { actions: true, sessions: true } } } });
  const users = members.map((member) => {
    const profile = metadata.find((m) => m.wallet.toLowerCase() === member.wallet.toLowerCase());
    return { wallet: member.wallet, label: profile?.label ?? null, roles: permissionsFromChain(member.roles), active: true, createdAt: profile?.createdAt ?? null, _count: profile?._count ?? { actions: 0, sessions: 0 } };
  });
  return json({ users });
});

const schema = z.object({ wallet: z.string().regex(/^0x[0-9a-fA-F]{40}$/), label: z.string().max(60).optional() }).strict();

/** Labels only. This endpoint cannot grant/revoke portal or on-chain authority. */
const localPOST = adminRoute(["SUPER_ADMIN"], async (admin, req) => {
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return error("Only wallet and label metadata may be updated. Permissions come from on-chain roles.", 400);
  const wallet = body.data.wallet.toLowerCase();
  const before = await prisma.adminUser.findUnique({ where: { wallet } });
  const user = await prisma.adminUser.upsert({ where: { wallet }, create: { wallet, label: body.data.label, roles: [] }, update: { label: body.data.label } });
  await audit(admin, "ADMIN_LABEL_UPDATED", { target: wallet, oldValue: before?.label ?? undefined, newValue: user.label ?? undefined });
  return json({ wallet: user.wallet, label: user.label });
});

export const GET = withNativeApi(localGET);
export const POST = withNativeApi(localPOST);
