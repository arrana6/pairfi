import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { ADMIN_COOKIE, lookupAdminFromCookie, onChainRoles } from "@/lib/admin/auth";
import { adminCookieFromRequest, serializeAdminSessionClearCookies, secureAdminCookies } from "@/lib/admin/session-cookie";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const result = await lookupAdminFromCookie(adminCookieFromRequest(req));
  if (!result.ok) {
    return json({ authenticated: false, code: result.code }, { status: 401 });
  }
  const admin = result.admin;
  const chain = await onChainRoles(admin.wallet);
  return json({ authenticated: true, wallet: admin.wallet, roles: admin.roles, label: admin.label, onChainRoles: chain });
}

export async function DELETE(req: NextRequest) {
  const result = await lookupAdminFromCookie(adminCookieFromRequest(req));
  if (result.ok) {
    await prisma.adminSession.delete({ where: { id: result.admin.sessionId } }).catch(() => undefined);
  }
  const res = NextResponse.json({ ok: true });
  for (const header of serializeAdminSessionClearCookies(secureAdminCookies())) {
    res.headers.append("Set-Cookie", header);
  }
  res.cookies.set(ADMIN_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: secureAdminCookies(),
    expires: new Date(0),
    maxAge: 0,
    path: "/",
  });
  return res;
}
