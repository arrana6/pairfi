import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { decodeAdminSessionCookieValue } from "@/lib/admin/session-token";
import { prisma } from "@/lib/db";
import { ADMIN_COOKIE, lookupAdminFromCookie, AdminAuthError } from "@/lib/admin/auth";
import { adminCookieFromRequest, serializeAdminSessionClearCookies, secureAdminCookies } from "@/lib/admin/session-cookie";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

async function localGET(req: NextRequest) {
  try {
    const result = await lookupAdminFromCookie(adminCookieFromRequest(req));
    if (!result.ok) {
      return json({ authenticated: false, code: result.code }, { status: 401, headers: { "Cache-Control": "no-store" } });
    }
    const admin = result.admin;
    return json({ authenticated: true, wallet: admin.wallet, roles: admin.roles, label: admin.label, onChainRoles: admin.onChainRoles }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof AdminAuthError) return error(err.message, err.status, undefined, err.code);
    return error("Admin session unavailable.", 503, undefined, "ADMIN_STORAGE_UNAVAILABLE");
  }
}

async function localDELETE(req: NextRequest) {
  const result = await decodeAdminSessionCookieValue(adminCookieFromRequest(req));
  if (result.ok) {
    try {
      await prisma.adminSession.deleteMany({ where: { id: result.sid } });
    } catch {
      return error("Unable to revoke the admin session. Please retry when native storage is available.", 503, undefined, "ADMIN_STORAGE_UNAVAILABLE");
    }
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

export const GET = withNativeApi(localGET);
export const DELETE = withNativeApi(localDELETE);
