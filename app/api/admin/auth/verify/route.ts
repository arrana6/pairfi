import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { parseSiweMessage } from "viem/siwe";
import { recoverMessageAddress } from "viem";
import { prisma } from "@/lib/db";
import { ADMIN_COOKIE, createSession, publicClient } from "@/lib/admin/auth";
import { adminSessionCookieWriteOptions, serializeAdminSessionSetCookie, secureAdminCookies } from "@/lib/admin/session-cookie";
import {
  evaluateNonce,
  evaluatePortalAdmin,
  evaluateSiweChain,
  logAdminAuthDiagnostic,
  normalizeAdminWallet,
  parseAdminVerifyPayload,
  requestMetaFromHeaders,
  siweDomainAllowed,
  siweUriAllowed,
  userMessageForAuthCode,
} from "@/lib/admin/siwe";
import { error } from "@/lib/api/serialize";
import { activeChain } from "@/lib/chain/config";

export const dynamic = "force-dynamic";

/**
 * Sign-In with Ethereum. The wallet must (1) produce a valid signature over the exact message it signed,
 * carrying a nonce we issued, (2) exist as an active AdminUser. Database roles gate the portal UI;
 * on-chain roles gate execution. Indexer bootstrap wallets are not consulted at login.
 */
export async function POST(req: NextRequest) {
  const parsedBody = parseAdminVerifyPayload(await req.json().catch(() => null));
  if (!parsedBody.ok) return error(parsedBody.message, 400, undefined, parsedBody.code);
  const { message, signature } = parsedBody;

  const parsed = parseSiweMessage(message);
  if (!parsed.address || !parsed.nonce || !parsed.domain || !parsed.uri) {
    return error(userMessageForAuthCode("INVALID_SIWE_MESSAGE"), 400, undefined, "INVALID_SIWE_MESSAGE");
  }

  const chain = evaluateSiweChain(parsed.chainId, activeChain.id);
  if (!chain.ok) return error(userMessageForAuthCode(chain.code), 400, undefined, chain.code);

  if (!siweDomainAllowed(parsed.domain, req.headers)) {
    logAdminAuthDiagnostic("domain_mismatch", { host: req.headers.get("host") });
    return error(userMessageForAuthCode("DOMAIN_MISMATCH"), 400, undefined, "DOMAIN_MISMATCH");
  }
  if (!siweUriAllowed(parsed.uri, req.headers)) {
    logAdminAuthDiagnostic("uri_mismatch", { host: req.headers.get("host") });
    return error(userMessageForAuthCode("URI_MISMATCH"), 400, undefined, "URI_MISMATCH");
  }

  const nonceRow = await prisma.adminNonce.findUnique({ where: { nonce: parsed.nonce } });
  const nonce = evaluateNonce(nonceRow);
  if (!nonce.ok) return error(userMessageForAuthCode(nonce.code), 401, undefined, nonce.code);

  let signatureOk = false;
  try {
    signatureOk = await publicClient.verifySiweMessage({ message, signature, nonce: parsed.nonce });
  } catch (err) {
    logAdminAuthDiagnostic("signature_verify_throw", { name: err instanceof Error ? err.name : "unknown" });
    signatureOk = false;
  }
  if (!signatureOk) return error(userMessageForAuthCode("SIGNATURE_INVALID"), 401, undefined, "SIGNATURE_INVALID");

  let recovered: string;
  try {
    recovered = await recoverMessageAddress({ message, signature });
  } catch {
    return error(userMessageForAuthCode("SIGNATURE_INVALID"), 401, undefined, "SIGNATURE_INVALID");
  }
  if (normalizeAdminWallet(recovered) !== normalizeAdminWallet(parsed.address)) {
    return error(userMessageForAuthCode("SIGNER_MISMATCH"), 401, undefined, "SIGNER_MISMATCH");
  }

  const wallet = normalizeAdminWallet(parsed.address);
  const user = await prisma.adminUser.findUnique({ where: { wallet } });
  const decision = evaluatePortalAdmin(wallet, user);
  if (!decision.ok) return error(decision.message, decision.status, undefined, decision.code);

  await prisma.adminNonce.update({ where: { nonce: parsed.nonce }, data: { wallet } });
  const meta = requestMetaFromHeaders(req.headers);
  let token: string;
  let expiresAt: Date;
  try {
    ({ token, expiresAt } = await createSession(wallet, meta));
  } catch (err) {
    logAdminAuthDiagnostic("session_create", {
      name: err instanceof Error ? err.name : "unknown",
      prisma: err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code) : undefined,
    });
    return error(userMessageForAuthCode("SESSION_CREATION_FAILED"), 500, undefined, "SESSION_CREATION_FAILED");
  }

  const secure = secureAdminCookies();
  const res = NextResponse.json({ ok: true, wallet, roles: decision.roles, code: "OK" });
  res.cookies.set(ADMIN_COOKIE, token, adminSessionCookieWriteOptions(expiresAt, secure));
  res.headers.append("Set-Cookie", serializeAdminSessionSetCookie(token, expiresAt, secure));

  try {
    await prisma.adminAction.create({
      data: { wallet, role: decision.roles.join(","), action: "LOGIN", ip: meta.ip, userAgent: meta.userAgent },
    });
  } catch (err) {
    logAdminAuthDiagnostic("login_audit", { name: err instanceof Error ? err.name : "unknown" });
  }
  return res;
}
