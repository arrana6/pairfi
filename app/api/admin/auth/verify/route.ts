import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { parseSiweMessage } from "viem/siwe";
import type { Hex } from "viem";
import { prisma } from "@/lib/db";
import { ADMIN_COOKIE, createSession, publicClient, requestMeta } from "@/lib/admin/auth";
import { adminSessionCookieOptions, evaluatePortalAdmin, normalizeAdminWallet, siweDomainAllowed } from "@/lib/admin/siwe";
import { error } from "@/lib/api/serialize";
import { activeChain } from "@/lib/chain/config";

export const dynamic = "force-dynamic";

/**
 * Sign-In with Ethereum. The wallet must (1) produce a valid signature over a message that carries a nonce we
 * issued, (2) exist as an active AdminUser. Database roles gate the portal UI; on-chain roles gate execution.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { message?: string; signature?: Hex } | null;
  if (!body?.message || !body.signature) return error("message and signature are required");

  const parsed = parseSiweMessage(body.message);
  if (!parsed.address || !parsed.nonce) return error("Malformed SIWE message");
  if (parsed.chainId !== activeChain.id) return error("Wrong chain in SIWE message");
  if (!siweDomainAllowed(parsed.domain, req.headers)) return error("SIWE domain mismatch");

  const nonce = await prisma.adminNonce.findUnique({ where: { nonce: parsed.nonce } });
  if (!nonce || nonce.expiresAt < new Date() || nonce.wallet) return error("Invalid or expired nonce", 401);

  const valid = await publicClient.verifySiweMessage({ message: body.message, signature: body.signature, nonce: parsed.nonce });
  if (!valid) return error("Invalid signature", 401);

  const wallet = normalizeAdminWallet(parsed.address);
  const user = await prisma.adminUser.findUnique({ where: { wallet } });
  const decision = evaluatePortalAdmin(wallet, user);
  if (!decision.ok) return error(decision.message, decision.status);

  await prisma.adminNonce.update({ where: { nonce: parsed.nonce }, data: { wallet } });
  const meta = await requestMeta();
  const { token, expiresAt } = await createSession(wallet, meta);
  await prisma.adminAction.create({ data: { wallet, role: decision.roles.join(","), action: "LOGIN", ip: meta.ip, userAgent: meta.userAgent } });

  const res = NextResponse.json({ ok: true, wallet, roles: decision.roles });
  res.cookies.set(ADMIN_COOKIE, token, adminSessionCookieOptions(expiresAt, process.env.NODE_ENV === "production"));
  return res;
}
