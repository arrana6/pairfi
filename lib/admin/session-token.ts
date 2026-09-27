import { SignJWT, jwtVerify } from "jose";
import { OPAQUE_ADMIN_SESSION_ID_PATTERN, type AdminSessionFailCode } from "@/lib/admin/session-cookie";
import { adminSessionSecretState, normalizeAdminWallet } from "@/lib/admin/siwe";

export const ADMIN_SESSION_SECRET_ENV = "ADMIN_SESSION_SECRET";

export function adminSessionSecretBytes(env: Record<string, string | undefined> = process.env): Uint8Array | null {
  if (adminSessionSecretState(env) !== "PRESENT") return null;
  return new TextEncoder().encode(env.ADMIN_SESSION_SECRET!.trim());
}

export async function signAdminSessionJwt(input: {
  sid: string;
  wallet: string;
  expiresAt: Date;
  secret: Uint8Array;
}): Promise<string> {
  return new SignJWT({ sid: input.sid, wallet: normalizeAdminWallet(input.wallet) })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(normalizeAdminWallet(input.wallet))
    .setIssuedAt()
    .setExpirationTime(Math.floor(input.expiresAt.getTime() / 1000))
    .sign(input.secret);
}

export async function readAdminSessionJwt(
  token: string,
  secret: Uint8Array,
): Promise<{ sid: string; wallet: string } | null> {
  try {
    const { payload } = await jwtVerify(token, secret);
    const sid = typeof payload.sid === "string" ? payload.sid : null;
    const wallet = typeof payload.wallet === "string" ? payload.wallet : null;
    if (!sid || !wallet) return null;
    return { sid, wallet: normalizeAdminWallet(wallet) };
  } catch {
    return null;
  }
}

export type DecodedAdminSessionCookie =
  | { ok: true; sid: string; wallet?: string }
  | { ok: false; code: AdminSessionFailCode };

/**
 * Cookie values are either a 32-byte hex AdminSession id (serverless-safe, no secret required)
 * or an HS256 JWT signed with ADMIN_SESSION_SECRET when that env is present and signing succeeds.
 */
export async function decodeAdminSessionCookieValue(
  token: string | undefined,
  env: Record<string, string | undefined> = process.env,
): Promise<DecodedAdminSessionCookie> {
  if (!token) return { ok: false, code: "NO_COOKIE" };
  if (OPAQUE_ADMIN_SESSION_ID_PATTERN.test(token)) {
    return { ok: true, sid: token.toLowerCase() };
  }
  const secret = adminSessionSecretBytes(env);
  if (!secret) return { ok: false, code: "INVALID_SESSION" };
  try {
    const payload = await readAdminSessionJwt(token, secret);
    if (!payload) return { ok: false, code: "BAD_SIGNATURE" };
    if (!payload.sid || !payload.wallet) return { ok: false, code: "INVALID_CLAIMS" };
    return { ok: true, sid: payload.sid, wallet: payload.wallet };
  } catch {
    return { ok: false, code: "BAD_SIGNATURE" };
  }
}

export async function encodeAdminSessionCookieValue(input: {
  sid: string;
  wallet: string;
  expiresAt: Date;
  env?: Record<string, string | undefined>;
}): Promise<string> {
  const env = input.env ?? process.env;
  const secret = adminSessionSecretBytes(env);
  if (secret) {
    try {
      return await signAdminSessionJwt({ sid: input.sid, wallet: input.wallet, expiresAt: input.expiresAt, secret });
    } catch {
      // Preview must still get a persistable cookie if JWT signing fails.
    }
  }
  return input.sid;
}

export function adminMeFromSession(
  session: { wallet: string; roles: string[]; label: string | null } | null,
): { authenticated: false } | { authenticated: true; wallet: string; roles: string[]; label: string | null } {
  if (!session) return { authenticated: false };
  return { authenticated: true, wallet: session.wallet, roles: session.roles, label: session.label };
}
