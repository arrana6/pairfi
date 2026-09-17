import { cookies, headers } from "next/headers";
import { createPublicClient, http, type Address } from "viem";
import { prisma } from "@/lib/db";
import { activeChain } from "@/lib/chain/config";
import { loadDeployment } from "@/lib/chain/deployment.server";
import { ProtocolAccessManagerAbi } from "@/lib/abis";
import type { AdminRole } from "@/lib/generated/prisma/enums";
import { readAdminSessionJwt, signAdminSessionJwt } from "@/lib/admin/session-token";
import { AdminLoginError, adminSessionSecretState } from "@/lib/admin/siwe";

export const ADMIN_COOKIE = "pairfi_admin";
const SESSION_TTL_SECONDS = 60 * 60 * 8;

function secret() {
  if (adminSessionSecretState() !== "PRESENT") {
    throw new AdminLoginError("Authentication session failed.", "SESSION_CREATION_FAILED");
  }
  return new TextEncoder().encode(process.env.ADMIN_SESSION_SECRET!.trim());
}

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

export async function createSession(wallet: string, meta: { ip?: string; userAgent?: string }) {
  const secretBytes = secret();
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  const session = await prisma.adminSession.create({ data: { wallet, expiresAt, ip: meta.ip, userAgent: meta.userAgent } });
  const token = await signAdminSessionJwt({ sid: session.id, wallet, expiresAt, secret: secretBytes });
  return { token, expiresAt };
}

export async function getAdmin(): Promise<AdminIdentity | null> {
  const jar = await cookies();
  const token = jar.get(ADMIN_COOKIE)?.value;
  if (!token) return null;
  try {
    const payload = await readAdminSessionJwt(token, secret());
    if (!payload) return null;
    const session = await prisma.adminSession.findUnique({ where: { id: payload.sid }, include: { user: true } });
    if (!session || session.expiresAt < new Date() || !session.user.active) return null;
    return { wallet: session.wallet as Address, roles: session.user.roles, label: session.user.label, sessionId: session.id };
  } catch {
    return null;
  }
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
export async function requireAdmin(roles?: AdminRole[]): Promise<AdminIdentity> {
  const admin = await getAdmin();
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
