import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { parseSiweMessage } from "viem/siwe";
import { recoverMessageAddress } from "viem";
import { prisma } from "@/lib/db";
import { ADMIN_COOKIE, AdminAuthError, createSession, publicClient } from "@/lib/admin/auth";
import { adminSessionCookieWriteOptions, secureAdminCookies } from "@/lib/admin/session-cookie";
import {
  evaluateNonce,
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
import { ADMIN_CHAIN_ID } from "@/lib/admin/roles";

export const dynamic = "force-dynamic";

/**
 * Sign-In with Ethereum. The wallet must (1) produce a valid signature over the exact message it signed,
 * carrying a nonce we issued, (2) hold a current 46630 ProtocolAccessManager role.
 * Native AdminUser metadata is reconstructed only after that proof; it grants no authority.
 */
async function localPOST(req: NextRequest) {
  const parsedBody = parseAdminVerifyPayload(await req.json().catch(() => null));
  if (!parsedBody.ok) return error(parsedBody.message, 400, undefined, parsedBody.code);
  const { message, signature } = parsedBody;

  const parsed = parseSiweMessage(message);
  if (!parsed.address || !parsed.nonce || !parsed.domain || !parsed.uri) {
    return error(userMessageForAuthCode("INVALID_SIWE_MESSAGE"), 400, undefined, "INVALID_SIWE_MESSAGE");
  }

  const chain = evaluateSiweChain(parsed.chainId, ADMIN_CHAIN_ID);
  if (!chain.ok) return error(userMessageForAuthCode(chain.code), 400, undefined, chain.code);

  if (!siweDomainAllowed(parsed.domain, req.headers)) {
    logAdminAuthDiagnostic("domain_mismatch", { host: req.headers.get("host") });
    return error(userMessageForAuthCode("DOMAIN_MISMATCH"), 400, undefined, "DOMAIN_MISMATCH");
  }
  if (!siweUriAllowed(parsed.uri, req.headers)) {
    logAdminAuthDiagnostic("uri_mismatch", { host: req.headers.get("host") });
    return error(userMessageForAuthCode("URI_MISMATCH"), 400, undefined, "URI_MISMATCH");
  }

  let nonceRow;
  try {
    nonceRow = await prisma.adminNonce.findUnique({ where: { nonce: parsed.nonce } });
  } catch {
    return error(userMessageForAuthCode("ADMIN_STORAGE_UNAVAILABLE"), 503, undefined, "ADMIN_STORAGE_UNAVAILABLE");
  }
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
  const meta = requestMetaFromHeaders(req.headers);
  let token: string;
  let expiresAt: Date;
  let roles: string[];
  try {
    ({ token, expiresAt, roles } = await createSession(wallet, meta, parsed.nonce));
  } catch (err) {
    if (err instanceof AdminAuthError) return error(err.message, err.status, undefined, err.code);
    logAdminAuthDiagnostic("session_create", {
      name: err instanceof Error ? err.name : "unknown",
      prisma: err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code) : undefined,
    });
    return error(userMessageForAuthCode("SESSION_CREATION_FAILED"), 500, undefined, "SESSION_CREATION_FAILED");
  }

  const secure = secureAdminCookies();
  const res = NextResponse.json({ ok: true, wallet, roles, code: "OK" }, { headers: { "Cache-Control": "no-store" } });
  res.cookies.set(ADMIN_COOKIE, token, adminSessionCookieWriteOptions(expiresAt, secure));

  try {
    await prisma.adminAction.create({
      data: { wallet, role: roles.join(","), action: "LOGIN", ip: meta.ip, userAgent: meta.userAgent },
    });
  } catch (err) {
    logAdminAuthDiagnostic("login_audit", { name: err instanceof Error ? err.name : "unknown" });
  }
  return res;
}

export const POST = withNativeApi(localPOST);
