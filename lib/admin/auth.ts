import { cookies, headers } from "next/headers";
import { createPublicClient, http, type Address } from "viem";
import { prisma } from "@/lib/db";
import { activeChain } from "@/lib/chain/config";
import { loadDeployment } from "@/lib/chain/deployment.server";
import { ProtocolAccessManagerAbi } from "@/lib/abis";
import type { AdminRole } from "@/lib/generated/prisma/enums";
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

export const publicClient = createPublicClient({
  chain: activeChain,
  transport: http(process.env.INDEXER_RPC_URL ?? activeChain.rpcUrls.default.http[0]),
});

export type AdminIdentity = {
  wallet: Address;
  roles: AdminRole[];
  label: string | null;
  sessionId: string;
};

export type AdminSessionLookup =
  | { ok: true; admin: AdminIdentity }
  | { ok: false; code: AdminSessionFailCode };

export async function createSession(wallet: string, meta: { ip?: string; userAgent?: string }) {
  const sid = newAdminSessionId();
  const expiresAt = new Date(Date.now() + ADMIN_SESSION_TTL_SECONDS * 1000);
  await prisma.adminSession.create({
    data: {
      id: sid,
      wallet: normalizeAdminWallet(wallet),
      expiresAt,
      ip: clipSessionMeta(meta.ip, 128),
      userAgent: clipSessionMeta(meta.userAgent, 512),
    },
  });
  const token = await encodeAdminSessionCookieValue({ sid, wallet: normalizeAdminWallet(wallet), expiresAt });
  return { token, expiresAt, sid };
}

export async function lookupAdminFromCookie(token: string | undefined): Promise<AdminSessionLookup> {
  const decoded = await decodeAdminSessionCookieValue(token);
  if (!decoded.ok) return decoded;
  const session = await prisma.adminSession.findUnique({ where: { id: decoded.sid }, include: { user: true } });
  if (!session) return { ok: false, code: "INVALID_SESSION" };
  if (session.expiresAt < new Date()) return { ok: false, code: "EXPIRED_SESSION" };
  if (!session.user) return { ok: false, code: "ADMIN_NOT_FOUND" };
  if (!session.user.active) return { ok: false, code: "ADMIN_INACTIVE" };
  if (decoded.wallet && normalizeAdminWallet(decoded.wallet) !== normalizeAdminWallet(session.wallet)) {
    return { ok: false, code: "INVALID_CLAIMS" };
  }
  return {
    ok: true,
    admin: {
      wallet: session.wallet as Address,
      roles: session.user.roles,
      label: session.user.label,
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
  ) {
    super(message);
  }
}

/** Require a signed-in admin holding at least one of the given database roles (SUPER_ADMIN always passes). */
export async function requireAdmin(roles?: AdminRole[], req?: Request): Promise<AdminIdentity> {
  const admin = await getAdmin(req);
  if (!admin) throw new AdminAuthError("Admin authentication required", 401);
  if (roles && roles.length && !admin.roles.includes("SUPER_ADMIN") && !roles.some((r) => admin.roles.includes(r))) {
    throw new AdminAuthError(`Requires one of: ${roles.join(", ")}`, 403);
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

export const ON_CHAIN_ROLES = [
  "DEFAULT_ADMIN_ROLE",
  "ASSET_MANAGER_ROLE",
  "RISK_MANAGER_ROLE",
  "FEE_MANAGER_ROLE",
  "TREASURY_MANAGER_ROLE",
  "EMERGENCY_ROLE",
  "OPERATIONS_ROLE",
] as const;

/** Which on-chain roles the wallet actually holds in ProtocolAccessManager — the final permission boundary. */
export async function onChainRoles(wallet: Address): Promise<Record<(typeof ON_CHAIN_ROLES)[number], boolean>> {
  const { accessManager } = loadDeployment(activeChain.id);
  const result = Object.fromEntries(ON_CHAIN_ROLES.map((r) => [r, false])) as Record<(typeof ON_CHAIN_ROLES)[number], boolean>;
  if (!accessManager) return result;
  const { keccak256, toBytes, zeroHash } = await import("viem");
  const ids = ON_CHAIN_ROLES.map((r) => (r === "DEFAULT_ADMIN_ROLE" ? zeroHash : keccak256(toBytes(r))));
  const reads = await publicClient.multicall({
    contracts: ids.map((id) => ({ address: accessManager, abi: ProtocolAccessManagerAbi, functionName: "hasRole" as const, args: [id, wallet] as const })),
    allowFailure: true,
  }).catch(() =>
    Promise.all(
      ids.map(async (id) => {
        try {
          const r = await publicClient.readContract({ address: accessManager, abi: ProtocolAccessManagerAbi, functionName: "hasRole", args: [id, wallet] });
          return { status: "success" as const, result: r };
        } catch {
          return { status: "failure" as const, result: undefined };
        }
      }),
    ),
  );
  ON_CHAIN_ROLES.forEach((r, i) => {
    result[r] = reads[i]?.status === "success" && Boolean(reads[i]?.result);
  });
  return result;
}
