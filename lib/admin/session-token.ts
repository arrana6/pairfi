import { SignJWT, jwtVerify } from "jose";

export async function signAdminSessionJwt(input: {
  sid: string;
  wallet: string;
  expiresAt: Date;
  secret: Uint8Array;
}): Promise<string> {
  return new SignJWT({ sid: input.sid, wallet: input.wallet })
    .setProtectedHeader({ alg: "HS256" })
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
    return { sid, wallet };
  } catch {
    return null;
  }
}

export function adminMeFromSession(
  session: { wallet: string; roles: string[]; label: string | null } | null,
): { authenticated: false } | { authenticated: true; wallet: string; roles: string[]; label: string | null } {
  if (!session) return { authenticated: false };
  return { authenticated: true, wallet: session.wallet, roles: session.roles, label: session.label };
}
