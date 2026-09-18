import { randomBytes } from "node:crypto";

export const ADMIN_COOKIE = "pairfi_admin";
export const ADMIN_SESSION_TTL_SECONDS = 60 * 60 * 8;
export const OPAQUE_ADMIN_SESSION_ID_PATTERN = /^[0-9a-f]{64}$/i;

export type AdminSessionFailCode =
  | "NO_COOKIE"
  | "INVALID_SESSION"
  | "BAD_SIGNATURE"
  | "EXPIRED_SESSION"
  | "INVALID_CLAIMS"
  | "ADMIN_NOT_FOUND"
  | "ADMIN_INACTIVE"
  | "SERVER_CONFIG_ERROR";

export type AdminSessionCookieWriteOptions = {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: "/";
  expires: Date;
  maxAge: number;
};

/** Host-only cookie: omit Domain so Preview binds to the current host, never Production. Secure on Vercel/production HTTPS. */
export function secureAdminCookies(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV === "production" || env.VERCEL === "1";
}

export function newAdminSessionId(): string {
  return randomBytes(32).toString("hex");
}

export function adminSessionCookieWriteOptions(
  expiresAt: Date,
  secure = secureAdminCookies(),
): AdminSessionCookieWriteOptions {
  return {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
    maxAge: ADMIN_SESSION_TTL_SECONDS,
  };
}

export function serializeAdminSessionSetCookie(
  token: string,
  expiresAt: Date,
  secure = secureAdminCookies(),
): string {
  const opts = adminSessionCookieWriteOptions(expiresAt, secure);
  const parts = [
    `${ADMIN_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${opts.maxAge}`,
    `Expires=${expiresAt.toUTCString()}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

/** Clear host-only Lax and leftover Strict cookies from earlier session attempts. */
export function serializeAdminSessionClearCookies(secure = secureAdminCookies()): string[] {
  const expires = "Thu, 01 Jan 1970 00:00:00 GMT";
  const base = `${ADMIN_COOKIE}=; Path=/; HttpOnly; Max-Age=0; Expires=${expires}`;
  const securePart = secure ? "; Secure" : "";
  return [`${base}; SameSite=Lax${securePart}`, `${base}; SameSite=Strict${securePart}`];
}

export function parseCookieHeader(header: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (name) out[name] = value;
  }
  return out;
}

export function adminCookieFromRequest(req: { headers: { get(name: string): string | null }; cookies?: { get(name: string): { value: string } | undefined } }): string | undefined {
  const fromStore = req.cookies?.get(ADMIN_COOKIE)?.value;
  if (fromStore) return fromStore;
  return parseCookieHeader(req.headers.get("cookie"))[ADMIN_COOKIE];
}

export function parseSetCookieNameAndAttrs(header: string): {
  name: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: string | null;
  path: string | null;
  domain: string | null;
  maxAge: number | null;
  expires: string | null;
} {
  const segments = header.split(";").map((s) => s.trim());
  const [nameValue, ...attrs] = segments;
  const name = nameValue?.split("=")[0] ?? "";
  const map = new Map<string, string | true>();
  for (const attr of attrs) {
    const eq = attr.indexOf("=");
    if (eq === -1) map.set(attr.toLowerCase(), true);
    else map.set(attr.slice(0, eq).trim().toLowerCase(), attr.slice(eq + 1).trim());
  }
  const maxAgeRaw = map.get("max-age");
  return {
    name,
    httpOnly: map.has("httponly"),
    secure: map.has("secure"),
    sameSite: typeof map.get("samesite") === "string" ? String(map.get("samesite")) : null,
    path: typeof map.get("path") === "string" ? String(map.get("path")) : null,
    domain: typeof map.get("domain") === "string" ? String(map.get("domain")) : null,
    maxAge: typeof maxAgeRaw === "string" ? Number(maxAgeRaw) : null,
    expires: typeof map.get("expires") === "string" ? String(map.get("expires")) : null,
  };
}

export function clipSessionMeta(value: string | undefined, max: number): string | undefined {
  if (!value) return undefined;
  return value.length <= max ? value : value.slice(0, max);
}
