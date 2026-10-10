import { createHash } from "node:crypto";
import { importSPKI, jwtVerify } from "jose";

export const USER_SESSION_COOKIE = "pairfi_user_session";
export const authenticatedOwnerId = (subject: string) => `usr_${createHash("sha256").update(subject).digest("hex")}`;
export const isAuthenticatedOwnerId = (value: string) => /^usr_[a-f0-9]{64}$/.test(value);

/** Verify Privy's app-scoped ES256 access token on every server request. */
export async function verifyPrivySession(token: string, env: Record<string, string | undefined> = process.env) {
  const appId = env.NEXT_PUBLIC_PRIVY_APP_ID?.trim();
  const pem = env.PRIVY_VERIFICATION_KEY?.replace(/\\n/g, "\n").trim();
  if (!appId || !pem || token.length > 8192) return null;
  try {
    const key = await importSPKI(pem, "ES256");
    const { payload } = await jwtVerify(token, key, {
      issuer: "privy.io", audience: appId, algorithms: ["ES256"], requiredClaims: ["sub", "exp", "iat", "sid"],
    });
    if (!payload.sub?.startsWith("did:privy:") || typeof payload.sid !== "string" || !payload.sid || !payload.exp) return null;
    return { ownerId: authenticatedOwnerId(payload.sub), expiresAt: new Date(payload.exp * 1000) };
  } catch { return null; }
}
