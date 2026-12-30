import { cookies } from "next/headers";
import { USER_SESSION_COOKIE, verifyPrivySession } from "@/lib/auth/privy-session";

export const runtime = "nodejs";

/** Hosted Preview always marks the session cookie Secure, even if NODE_ENV is mis-set. */
function sessionCookieSecure(env: NodeJS.ProcessEnv = process.env) {
  return env.NODE_ENV === "production" || env.VERCEL === "1";
}

function loopbackHost(host: string) {
  const name = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "").toLowerCase();
  return name === "localhost" || name === "127.0.0.1" || name === "::1";
}

/**
 * Origin must match the request URL. `next dev -H 127.0.0.1` still reports that URL as
 * localhost, so a loopback Host header that exactly matches Origin is the same browser.
 * Forwarded-host headers are not consulted.
 */
function sameOrigin(req: Request) {
  const originHeader = req.headers.get("origin");
  if (!originHeader) return false;
  let origin: URL;
  let requestUrl: URL;
  try {
    origin = new URL(originHeader);
    requestUrl = new URL(req.url);
  } catch {
    return false;
  }
  // Origin must be exactly an origin (no path, query, credentials, or fragment).
  if (origin.origin !== originHeader) return false;
  if (origin.origin === requestUrl.origin) return true;
  const host = req.headers.get("host");
  return host != null
    && origin.host === host
    && origin.protocol === requestUrl.protocol
    && loopbackHost(requestUrl.host)
    && loopbackHost(host);
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Invalid origin." }, { status: 403 });
  const token = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  // Missing Privy config, forged tokens, and JWKS failures all fail closed here.
  const session = await verifyPrivySession(token);
  if (!session) {
    (await cookies()).delete(USER_SESSION_COOKIE);
    return Response.json({ error: "Sign in required." }, { status: 401 });
  }
  (await cookies()).set(USER_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: sessionCookieSecure(),
    path: "/",
    expires: session.expiresAt,
  });
  return Response.json({ authenticated: true, ownerId: session.ownerId }, { headers: { "cache-control": "no-store" } });
}

export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Invalid origin." }, { status: 403 });
  (await cookies()).delete(USER_SESSION_COOKIE);
  return Response.json({ authenticated: false }, { headers: { "cache-control": "no-store" } });
}
