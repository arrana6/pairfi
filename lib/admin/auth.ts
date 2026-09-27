import { cookies, headers } from "next/headers";
import type { Address } from "viem";
import { prisma } from "@/lib/db";
import { onChainRoles } from "@/lib/admin/authority.server";
import { hasAdminPermission, permissionsFromChain, type AdminPermission, type OnChainRoles } from "@/lib/admin/roles";
import { encodeAdminSessionCookieValue, decodeAdminSessionCookieValue } from "@/lib/admin/session-token";
import {
  ADMIN_COOKIE,
  ADMIN_SESSION_TTL_SECONDS,
  adminCookieFromRequest,
  clipSessionMeta,
  newAdminSessionId,
  type AdminSessionFailCode,
} from "@/lib/admin/session-cookie";
import { logAdminAuthDiagnostic, normalizeAdminWallet } from "@/lib/admin/siwe";

export { ADMIN_COOKIE } from "@/lib/admin/session-cookie";
export { publicClient, onChainRoles } from "@/lib/admin/authority.server";
export { ON_CHAIN_ROLES } from "@/lib/admin/roles";

export type AdminIdentity = {
  wallet: Address;
  roles: AdminPermission[];
  onChainRoles: OnChainRoles;
  label: string | null;
  sessionId: string;
};

export type AdminSessionLookup =
  | { ok: true; admin: AdminIdentity }
  | { ok: false; code: AdminSessionFailCode };

/** Called only after SIWE verification. Nonce consumption and session persistence are atomic. */
export async function createSession(wallet: string, meta: { ip?: string; userAgent?: string }, nonce: string) {
  const normalized = normalizeAdminWallet(wallet);
  const roles = await verifiedRoles(normalized as Address);
  if (!hasAdminPermission(roles)) throw new AdminAuthError("Wallet has no PairFi admin role on chain 46630.", 403, "ADMIN_NOT_FOUND");
  const sid = newAdminSessionId();
  const expiresAt = new Date(Date.now() + ADMIN_SESSION_TTL_SECONDS * 1000);
  const token = await encodeAdminSessionCookieValue({ sid, wallet: normalized, expiresAt });
  try {
    await prisma.$transaction(async (tx) => {
      const consumed = await tx.adminNonce.updateMany({
        where: { nonce, wallet: null, expiresAt: { gt: new Date() } }, data: { wallet: normalized },
      });
      if (consumed.count !== 1) throw new AdminAuthError("Authentication request expired", 401, "INVALID_NONCE");
      // Required by existing session/audit foreign keys. This row is supplemental, never an allowlist.
      // Preserve existing metadata; missing native rows are reconstructed after live role verification.
      await tx.adminUser.upsert({ where: { wallet: normalized }, create: { wallet: normalized, roles: [] }, update: {} });
      await tx.adminSession.create({
        data: { id: sid, wallet: normalized, expiresAt, ip: clipSessionMeta(meta.ip, 128), userAgent: clipSessionMeta(meta.userAgent, 512) },
      });
    });
  } catch (err) {
    if (err instanceof AdminAuthError) throw err;
    throw new AdminAuthError("Admin session storage is unavailable. Please try again when the native database is restored.", 503, "ADMIN_STORAGE_UNAVAILABLE");
  }
  return { token, expiresAt, sid, roles: permissionsFromChain(roles) };
}

async function verifiedRoles(wallet: Address): Promise<OnChainRoles> {
  try { return await onChainRoles(wallet); }
  catch {
    throw new AdminAuthError("Unable to verify admin roles on Robinhood Chain Testnet (46630). Please retry.", 503, "ROLE_LOOKUP_UNAVAILABLE");
  }
}

export async function lookupAdminFromCookie(token: string | undefined): Promise<AdminSessionLookup> {
  const decoded = await decodeAdminSessionCookieValue(token);
  if (!decoded.ok) return decoded;
  let session;
  try {
    session = await prisma.adminSession.findUnique({ where: { id: decoded.sid }, include: { user: true } });
  } catch {
    throw new AdminAuthError("Admin session storage is unavailable. Please try again when the native database is restored.", 503, "ADMIN_STORAGE_UNAVAILABLE");
  }
  if (!session) return { ok: false, code: "INVALID_SESSION" };
  if (session.expiresAt <= new Date()) return { ok: false, code: "EXPIRED_SESSION" };

  if (decoded.wallet && normalizeAdminWallet(decoded.wallet) !== normalizeAdminWallet(session.wallet)) {
    return { ok: false, code: "INVALID_CLAIMS" };
  }
  const roles = await verifiedRoles(session.wallet as Address);
  if (!hasAdminPermission(roles)) return { ok: false, code: "ADMIN_NOT_FOUND" };
  return {
    ok: true,
    admin: {
      wallet: session.wallet as Address,
      roles: permissionsFromChain(roles),
      onChainRoles: roles,
      label: session.user?.label ?? null,
      sessionId: session.id,
    },
  };
}

export async function getAdmin(req?: Request): Promise<AdminIdentity | null> {
  let token: string | undefined;
  if (req) token = adminCookieFromRequest(req);
  if (!token) {
    try {
      token = (await cookies()).get(ADMIN_COOKIE)?.value;
    } catch (err) {
      logAdminAuthDiagnostic("cookie_store", { name: err instanceof Error ? err.name : "unknown" });
    }
  }
  const result = await lookupAdminFromCookie(token);
  return result.ok ? result.admin : null;
}

export class AdminAuthError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string = "ADMIN_AUTH_REQUIRED",
  ) {
    super(message);
  }
}

/** Every request rechecks live on-chain authority; database metadata never grants access. */
export async function requireAdmin(roles?: AdminPermission[], req?: Request): Promise<AdminIdentity> {
  const admin = await getAdmin(req);
  if (!admin) throw new AdminAuthError("Admin authentication required", 401);
  if (!hasAdminPermission(admin.onChainRoles, roles)) {
    throw new AdminAuthError(`Requires one of: ${roles?.join(", ")}`, 403);
  }
  return admin;
}

export async function requestMeta() {
  const h = await headers();
  return {
    ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? undefined,
    userAgent: h.get("user-agent") ?? undefined,
  };
}

export async function audit(admin: AdminIdentity, action: string, data: { target?: string; oldValue?: string; newValue?: string; txHash?: string }) {
  const meta = await requestMeta();
  return prisma.adminAction.create({
    data: {
      wallet: admin.wallet.toLowerCase(),
      role: admin.roles.join(","),
      action,
      target: data.target,
      oldValue: data.oldValue,
      newValue: data.newValue,
      txHash: data.txHash,
      ip: meta.ip,
      userAgent: meta.userAgent,
    },
  });
}
