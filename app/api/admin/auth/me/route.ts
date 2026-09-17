import { NextResponse } from "next/server";
import { getAdmin, onChainRoles, ADMIN_COOKIE } from "@/lib/admin/auth";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

export async function GET() {
  const admin = await getAdmin();
  if (!admin) return json({ authenticated: false }, { status: 401 });
  const chain = await onChainRoles(admin.wallet);
  return json({ authenticated: true, wallet: admin.wallet, roles: admin.roles, label: admin.label, onChainRoles: chain });
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, "", { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", expires: new Date(0), path: "/" });
  return res;
}
