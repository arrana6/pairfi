import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

export const USER_SESSION_COOKIE = "pairfi_user_session";
export const authenticatedOwnerId = (subject: string) => `usr_${createHash("sha256").update(subject).digest("hex")}`;
export const isAuthenticatedOwnerId = (value: string) => /^usr_[a-f0-9]{64}$/.test(value);

/**
 * Agents feedback/notifications (and all owner-scoped agents APIs) must resolve identity
 * only through this cookie + verifyPrivySession. Client headers such as x-pairfi-agent-owner,
 * x-owner-id, or wallet never establish a session on the Next host.
 */
export const OWNER_SESSION_IDENTITY_SOURCE = "pairfi_user_session+privy_jwks" as const;

// Retain jose's cache and fetch coalescing across requests. Only server configuration
// can replace this resolver; no JWT header or claim supplies a URL or a trusted key.
let trustedJwks: { url: string; resolve: ReturnType<typeof createRemoteJWKSet> } | undefined;

function privyJwks(rawUrl: string) {
  const url = new URL(rawUrl);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new Error("Invalid Privy JWKS configuration.");
  }
  if (trustedJwks?.url !== url.href) {
    trustedJwks = {
      url: url.href,
      resolve: createRemoteJWKSet(url, {
        timeoutDuration: 5_000,
        cooldownDuration: 30_000,
        cacheMaxAge: 600_000,
      }),
    };
  }
  return trustedJwks.resolve;
}

/** Verify Privy's app-scoped ES256 access token on every server request. */
export async function verifyPrivySession(token: string, env: Record<string, string | undefined> = process.env) {
  const appId = env.NEXT_PUBLIC_PRIVY_APP_ID?.trim();
  const jwksUrl = env.PRIVY_JWKS_URL?.trim();
  if (!appId || !jwksUrl || !token || token.length > 8192) return null;
  try {
    const { payload } = await jwtVerify(token, privyJwks(jwksUrl), {
      issuer: "privy.io", audience: appId, algorithms: ["ES256"], requiredClaims: ["sub", "exp", "iat", "sid"],
    });
    if (!payload.sub?.startsWith("did:privy:") || typeof payload.sid !== "string" || !payload.sid || !payload.exp) return null;
    return { ownerId: authenticatedOwnerId(payload.sub), expiresAt: new Date(payload.exp * 1000) };
  } catch { return null; }
}
