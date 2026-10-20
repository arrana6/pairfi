import { cookies } from "next/headers";
import { USER_SESSION_COOKIE, verifyPrivySession } from "@/lib/auth/privy-session";

export const runtime = "nodejs";
function sameOrigin(req: Request) { return req.headers.get("origin") === new URL(req.url).origin; }
export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Invalid origin." }, { status: 403 });
  const token = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const session = await verifyPrivySession(token);
  if (!session) {
    (await cookies()).delete(USER_SESSION_COOKIE);
    return Response.json({ error: "Sign in required." }, { status: 401 });
  }
  (await cookies()).set(USER_SESSION_COOKIE, token, {
    httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/", expires: session.expiresAt,
  });
  return Response.json({ authenticated: true, ownerId: session.ownerId }, { headers: { "cache-control": "no-store" } });
}
export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Invalid origin." }, { status: 403 });
  (await cookies()).delete(USER_SESSION_COOKIE);
  return Response.json({ authenticated: false }, { headers: { "cache-control": "no-store" } });
}
