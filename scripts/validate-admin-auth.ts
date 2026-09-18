/**
 * Admin SIWE login invariants. No private keys of user wallets; local throwaway accounts only.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { generateSiweNonce, parseSiweMessage, validateSiweMessage } from "viem/siwe";
import { recoverMessageAddress, verifyMessage, type Hex } from "viem";
import {
  ADMIN_NONCE_PATTERN,
  ADMIN_SIWE_STATEMENT,
  AdminLoginError,
  adminSessionCookieOptions,
  adminSessionSecretState,
  assertMatchingSiweAddress,
  buildAdminSiweMessage,
  checksumAdminWallet,
  evaluateNonce,
  evaluatePortalAdmin,
  evaluateSiweChain,
  mapAdminLoginError,
  normalizeAdminWallet,
  parseAdminVerifyPayload,
  requestAdminWalletSignature,
  siweDomainAllowed,
  siweUriAllowed,
  userMessageForAuthCode,
} from "@/lib/admin/siwe";
import { adminMeFromSession, decodeAdminSessionCookieValue, encodeAdminSessionCookieValue, readAdminSessionJwt, signAdminSessionJwt, ADMIN_SESSION_SECRET_ENV } from "@/lib/admin/session-token";
import {
  ADMIN_COOKIE,
  ADMIN_SESSION_TTL_SECONDS,
  adminSessionCookieWriteOptions,
  newAdminSessionId,
  parseSetCookieNameAndAttrs,
  serializeAdminSessionClearCookies,
  serializeAdminSessionSetCookie,
  secureAdminCookies,
} from "@/lib/admin/session-cookie";
import {
  ADMIN_QUERY_ROOT,
  adminIdentityVisible,
  adminMutationsAllowed,
  adminPortalContentVisible,
  adminReconnectUnlocksWithoutSiwe,
  adminSidebarVisible,
  adminWalletsMatch,
  formatAdminWalletPreview,
  resolveAdminPortalGate,
  type AdminPortalGateState,
} from "@/lib/admin/portal-gate";

const PREVIEW_HOST = "pairfi-git-release-46630-public-ready-redeploy-me-deb8.vercel.app";
const PREVIEW_ORIGIN = `https://${PREVIEW_HOST}`;
const TARGET = "0xa97f3C59867a243E87A1Fd1D0Dbdf55F08d98BA5";
const TARGET_LOWER = "0xa97f3c59867a243e87a1fd1d0dbdf55f08d98ba5";

function headers(map: Record<string, string>) {
  return {
    get(name: string) {
      return map[name.toLowerCase()] ?? null;
    },
  };
}

function testNonceGeneration() {
  const nonce = generateSiweNonce();
  assert.match(nonce, ADMIN_NONCE_PATTERN);
  assert.ok(nonce.length >= 8);
  const missing = evaluateNonce(null);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.code, "NONCE_MISSING");
  const fresh = { expiresAt: new Date(Date.now() + 60_000), wallet: null };
  assert.equal(evaluateNonce(fresh).ok, true);
  const consumed = evaluateNonce({ expiresAt: new Date(Date.now() + 60_000), wallet: TARGET_LOWER });
  assert.equal(consumed.ok, false);
  if (!consumed.ok) assert.equal(consumed.code, "INVALID_NONCE");
  const expired = { expiresAt: new Date(Date.now() - 1000), wallet: null };
  assert.equal(evaluateNonce(expired).ok, false);
}

function testValidPreviewSiweMessage() {
  const nonce = generateSiweNonce();
  const issuedAt = new Date("2026-09-16T19:00:00.000Z");
  const message = buildAdminSiweMessage({
    address: TARGET,
    chainId: 46630,
    domain: PREVIEW_HOST,
    uri: PREVIEW_ORIGIN,
    nonce,
    issuedAt,
  });
  const parsed = parseSiweMessage(message);
  assert.equal(parsed.chainId, 46630);
  assert.equal(parsed.domain, PREVIEW_HOST);
  assert.equal(parsed.uri, PREVIEW_ORIGIN);
  assert.equal(parsed.nonce, nonce);
  assert.equal(parsed.statement, ADMIN_SIWE_STATEMENT);
  assert.equal(normalizeAdminWallet(parsed.address ?? ""), TARGET_LOWER);
  assert.equal(parsed.address, checksumAdminWallet(TARGET));
  assert.ok(parsed.issuedAt);
  assert.equal(true, validateSiweMessage({ message: parsed, domain: PREVIEW_HOST, nonce }));
  assert.equal(evaluateSiweChain(parsed.chainId, 46630).ok, true);
  assert.equal(evaluateSiweChain(31337, 46630).ok, false);
  assert.equal(evaluateSiweChain(4663, 46630).ok, false);
}

function testAddressNormalization() {
  assert.equal(normalizeAdminWallet(TARGET), TARGET_LOWER);
  assert.equal(checksumAdminWallet(TARGET_LOWER), TARGET);
}

function testDomainAndUriPolicy() {
  const preview = headers({ host: PREVIEW_HOST, "x-forwarded-proto": "https" });
  assert.equal(siweDomainAllowed(PREVIEW_HOST, preview), true);
  assert.equal(siweUriAllowed(PREVIEW_ORIGIN, preview), true);
  assert.equal(siweUriAllowed(`${PREVIEW_ORIGIN}/`, preview), true);
  assert.equal(siweDomainAllowed("localhost:4174", preview), false);
  assert.equal(siweUriAllowed("https://localhost:4174", preview), false);
  assert.equal(siweDomainAllowed("pairfi.vercel.app", preview), false);
  assert.equal(siweUriAllowed("https://pairfi.vercel.app", preview), false);
  assert.equal(siweDomainAllowed("evil.example", preview), false);
  assert.equal(siweDomainAllowed(undefined, preview), false);
  assert.equal(siweUriAllowed(undefined, preview), false);
  const local = headers({ host: "127.0.0.1:4174" });
  assert.equal(siweDomainAllowed("127.0.0.1:4174", local), true);
  assert.equal(siweUriAllowed("http://127.0.0.1:4174", local), true);
  assert.equal(siweDomainAllowed(PREVIEW_HOST, local), false);
  assert.equal(siweUriAllowed(PREVIEW_ORIGIN, local), false);
}

function testPortalAdminDecisions() {
  const superAdmin = evaluatePortalAdmin(TARGET, {
    wallet: TARGET_LOWER,
    active: true,
    roles: ["SUPER_ADMIN"],
  });
  assert.equal(superAdmin.ok, true);
  if (superAdmin.ok) {
    assert.equal(superAdmin.wallet, TARGET_LOWER);
    assert.ok(superAdmin.roles.includes("SUPER_ADMIN"));
  }

  const unknown = evaluatePortalAdmin(TARGET, null);
  assert.equal(unknown.ok, false);
  if (!unknown.ok) {
    assert.equal(unknown.status, 403);
    assert.equal(unknown.code, "ADMIN_NOT_FOUND");
    assert.equal(unknown.message, "Wallet not authorized");
  }

  const inactive = evaluatePortalAdmin(TARGET, {
    wallet: TARGET_LOWER,
    active: false,
    roles: ["SUPER_ADMIN"],
  });
  assert.equal(inactive.ok, false);
  if (!inactive.ok) {
    assert.equal(inactive.code, "ADMIN_INACTIVE");
    assert.equal(inactive.message, "Wallet not authorized");
  }

  const other = evaluatePortalAdmin("0x0000000000000000000000000000000000000001", {
    wallet: TARGET_LOWER,
    active: true,
    roles: ["SUPER_ADMIN"],
  });
  assert.equal(other.ok, false);

  const bootstrap = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
  const provisionedNotBootstrap = evaluatePortalAdmin(TARGET, {
    wallet: TARGET_LOWER,
    active: true,
    roles: ["SUPER_ADMIN"],
  });
  assert.equal(provisionedNotBootstrap.ok, true);
  assert.notEqual(TARGET_LOWER, bootstrap);
}

function testSessionSecretState() {
  assert.equal(adminSessionSecretState({}), "MISSING");
  assert.equal(adminSessionSecretState({ ADMIN_SESSION_SECRET: "" }), "MISSING");
  assert.equal(adminSessionSecretState({ ADMIN_SESSION_SECRET: "short" }), "INVALID CONFIG");
  assert.equal(adminSessionSecretState({ ADMIN_SESSION_SECRET: "test-admin-session-secret-key" }), "PRESENT");
}

function testPayloadParser() {
  assert.equal(parseAdminVerifyPayload(null).ok, false);
  assert.equal(parseAdminVerifyPayload({ message: "m" }).ok, false);
  assert.equal(parseAdminVerifyPayload({ message: "m", signature: "nope" }).ok, false);
  const ok = parseAdminVerifyPayload({ message: "siwe", signature: "0xabc" });
  assert.equal(ok.ok, true);
}

async function testSignatureAndSession() {
  const account = privateKeyToAccount(generatePrivateKey());
  const nonce = generateSiweNonce();
  const message = buildAdminSiweMessage({
    address: account.address,
    chainId: 46630,
    domain: PREVIEW_HOST,
    uri: PREVIEW_ORIGIN,
    nonce,
  });
  const parsed = parseSiweMessage(message);
  assert.equal(parsed.chainId, 46630);
  assertMatchingSiweAddress(parsed.address!, account.address);
  assert.equal(message.includes(nonce), true);

  const signature = await requestAdminWalletSignature({
    walletClient: { signMessage: (args) => account.signMessage({ message: args.message }) },
    address: account.address,
    message,
  });
  assert.match(signature, /^0x[0-9a-fA-F]+$/);
  const recoveredOk = await verifyMessage({ address: account.address, message, signature });
  assert.equal(recoveredOk, true);
  const recovered = await recoverMessageAddress({ message, signature });
  assert.equal(normalizeAdminWallet(recovered), normalizeAdminWallet(account.address));

  const reconstructed = buildAdminSiweMessage({
    address: account.address,
    chainId: 46630,
    domain: PREVIEW_HOST,
    uri: PREVIEW_ORIGIN,
    nonce,
    issuedAt: parsed.issuedAt,
  });
  assert.equal(reconstructed, message);

  const other = privateKeyToAccount(generatePrivateKey());
  const wrongSig = await other.signMessage({ message });
  const wrong = await verifyMessage({ address: account.address, message, signature: wrongSig }).catch(() => false);
  assert.equal(wrong, false);

  const badSig = (`0x${"ab".repeat(65)}`) as Hex;
  const bad = await verifyMessage({ address: account.address, message, signature: badSig }).catch(() => false);
  assert.equal(bad, false);

  assert.throws(
    () => assertMatchingSiweAddress(account.address, TARGET),
    (err: unknown) => err instanceof AdminLoginError && err.code === "wallet_mismatch",
  );

  const secret = new TextEncoder().encode("test-admin-session-secret-key");
  const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const token = await signAdminSessionJwt({
    sid: "session-1",
    wallet: TARGET_LOWER,
    expiresAt,
    secret,
  });
  const payload = await readAdminSessionJwt(token, secret);
  assert.deepEqual(payload, { sid: "session-1", wallet: TARGET_LOWER });

  const me = adminMeFromSession({
    wallet: TARGET_LOWER,
    roles: ["SUPER_ADMIN"],
    label: "Owner",
  });
  assert.equal(me.authenticated, true);
  if (me.authenticated) {
    assert.equal(me.wallet, TARGET_LOWER);
    assert.deepEqual(me.roles, ["SUPER_ADMIN"]);
  }
  assert.equal(adminMeFromSession(null).authenticated, false);

  const cookie = adminSessionCookieOptions(expiresAt, true);
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.sameSite, "lax");
  assert.equal(cookie.path, "/");
  assert.equal(cookie.secure, true);
  assert.equal(cookie.expires, expiresAt);
}

async function testVisibleAuthErrors() {
  await assert.rejects(
    () =>
      requestAdminWalletSignature({
        walletClient: null,
        address: TARGET,
        message: "siwe",
      }),
    (err: unknown) =>
      err instanceof AdminLoginError &&
      err.code === "no_wallet_client" &&
      err.message === "Unable to request wallet signature.",
  );
  assert.equal(userMessageForAuthCode("SIGNATURE_INVALID"), "Wallet signature invalid");
  assert.equal(
    userMessageForAuthCode("SESSION_CREATION_FAILED"),
    "Authentication succeeded but the admin session could not be established.",
  );
  assert.equal(userMessageForAuthCode("ADMIN_NOT_FOUND"), "Wallet not authorized");
  assert.equal(userMessageForAuthCode("INVALID_NONCE"), "Authentication request expired");
  assert.equal(mapAdminLoginError({ code: "SIGNATURE_INVALID", message: "Invalid signature" }), "Wallet signature invalid");
  assert.equal(mapAdminLoginError({ name: "UserRejectedRequestError", shortMessage: "User rejected the request." }), "Signature request was rejected.");
  assert.equal(mapAdminLoginError({ name: "ConnectorNotConnectedError", message: "Connector not connected." }), "Connected wallet changed. Please reconnect.");
  assert.equal(mapAdminLoginError({}), "Admin authentication failed.");
}

function testNoHardcodedWalletBypass() {
  const hook = readFileSync(new URL("../hooks/use-admin.ts", import.meta.url), "utf8");
  const verify = readFileSync(new URL("../app/api/admin/auth/verify/route.ts", import.meta.url), "utf8");
  const me = readFileSync(new URL("../app/api/admin/auth/me/route.ts", import.meta.url), "utf8");
  const api = readFileSync(new URL("../hooks/use-api.ts", import.meta.url), "utf8");
  const shell = readFileSync(new URL("../components/admin/admin-shell.tsx", import.meta.url), "utf8");
  const auth = readFileSync(new URL("../lib/admin/auth.ts", import.meta.url), "utf8");
  const gate = readFileSync(new URL("../lib/admin/portal-gate.ts", import.meta.url), "utf8");
  const action = readFileSync(new URL("../components/admin/admin-action.tsx", import.meta.url), "utf8");
  for (const src of [hook, verify, shell, gate, action]) {
    assert.doesNotMatch(src, /0xa97f3C59867a243E87A1Fd1D0Dbdf55F08d98BA5/i);
    assert.doesNotMatch(src, /if\s*\(.*wallet.*===/);
  }
  assert.doesNotMatch(hook, /useSignMessage/);
  assert.match(hook, /useWalletClient/);
  assert.match(hook, /signMessage/);
  assert.match(hook, /credentials:\s*"include"/);
  assert.match(hook, /removeQueries\(\{\s*queryKey:\s*\[\.\.\.ADMIN_QUERY_ROOT\]/);
  assert.match(hook, /enabled:\s*portalUnlocked/);
  assert.match(hook, /session_locked/);
  assert.match(api, /credentials:\s*"include"/);
  assert.match(verify, /recoverMessageAddress/);
  assert.match(verify, /adminAction.create/);
  assert.match(verify, /SESSION_CREATION_FAILED/);
  assert.doesNotMatch(verify, /adminSessionSecretState\(\) !== "PRESENT"/);
  assert.doesNotMatch(verify, /process\.env\.ADMIN_BOOTSTRAP_WALLETS/);
  assert.match(verify, /serializeAdminSessionSetCookie/);
  assert.match(me, /lookupAdminFromCookie/);
  assert.match(me, /serializeAdminSessionClearCookies/);
  assert.match(auth, /newAdminSessionId/);
  assert.match(auth, /encodeAdminSessionCookieValue/);
  assert.match(shell, /loginError/);
  assert.match(shell, /resolveAdminPortalGate|portalGate/);
  assert.match(shell, /data-admin-gate="LOADING"/);
  assert.match(shell, /data-admin-gate="SESSION_LOCKED_WALLET_DISCONNECTED"/);
  assert.match(shell, /data-admin-gate="SESSION_WALLET_MISMATCH"/);
  assert.match(shell, /data-admin-gate="UNAUTHENTICATED"/);
  assert.match(shell, /data-admin-gate="AUTHENTICATED_AND_MATCHED"/);
  assert.match(shell, /Admin session locked/);
  assert.match(shell, /Wallet mismatch/);
  assert.match(shell, /Switch wallet/);
  assert.match(action, /mutationsAllowed/);
  assert.equal(ADMIN_QUERY_ROOT[0], "admin");
}

function assertHidden(state: AdminPortalGateState) {
  assert.equal(adminPortalContentVisible(state), false);
  assert.equal(adminMutationsAllowed(state), false);
  assert.equal(adminIdentityVisible(state), false);
  assert.equal(adminSidebarVisible(state), false);
}

function testAdminSessionWalletLock() {
  const other = privateKeyToAccount(generatePrivateKey()).address;

  // A. no session + no wallet → login wall
  const a = resolveAdminPortalGate({
    sessionLoading: false,
    walletReady: true,
    sessionAuthenticated: false,
    sessionWallet: null,
    connectedWallet: null,
  });
  assert.equal(a, "UNAUTHENTICATED");
  assertHidden(a);

  // B. no session + wallet connected → sign-in screen
  const b = resolveAdminPortalGate({
    sessionLoading: false,
    walletReady: true,
    sessionAuthenticated: false,
    sessionWallet: null,
    connectedWallet: TARGET,
  });
  assert.equal(b, "UNAUTHENTICATED");
  assertHidden(b);

  // C. valid session + same wallet connected → dashboard
  const c = resolveAdminPortalGate({
    sessionLoading: false,
    walletReady: true,
    sessionAuthenticated: true,
    sessionWallet: TARGET_LOWER,
    connectedWallet: TARGET,
  });
  assert.equal(c, "AUTHENTICATED_AND_MATCHED");
  assert.equal(adminPortalContentVisible(c), true);
  assert.equal(adminMutationsAllowed(c), true);
  assert.equal(adminIdentityVisible(c), true);
  assert.equal(adminSidebarVisible(c), true);

  // D. valid session + wallet disconnected → locked, dashboard hidden
  const d = resolveAdminPortalGate({
    sessionLoading: false,
    walletReady: true,
    sessionAuthenticated: true,
    sessionWallet: TARGET_LOWER,
    connectedWallet: null,
  });
  assert.equal(d, "SESSION_LOCKED_WALLET_DISCONNECTED");
  assertHidden(d);

  // E. valid session + different wallet → mismatch, dashboard hidden
  const e = resolveAdminPortalGate({
    sessionLoading: false,
    walletReady: true,
    sessionAuthenticated: true,
    sessionWallet: TARGET_LOWER,
    connectedWallet: other,
  });
  assert.equal(e, "SESSION_WALLET_MISMATCH");
  assertHidden(e);

  // F. lowercase session + checksummed wallet → match
  assert.equal(adminWalletsMatch(TARGET_LOWER, TARGET), true);
  assert.equal(
    resolveAdminPortalGate({
      sessionLoading: false,
      walletReady: true,
      sessionAuthenticated: true,
      sessionWallet: TARGET_LOWER,
      connectedWallet: checksumAdminWallet(TARGET_LOWER),
    }),
    "AUTHENTICATED_AND_MATCHED",
  );
  assert.equal(formatAdminWalletPreview(TARGET_LOWER), "0xa97f…8BA5");

  // G. sign out → session cleared → login wall
  const g = resolveAdminPortalGate({
    sessionLoading: false,
    walletReady: true,
    sessionAuthenticated: false,
    sessionWallet: undefined,
    connectedWallet: TARGET,
  });
  assert.equal(g, "UNAUTHENTICATED");
  assertHidden(g);

  // H. same wallet reconnects while session valid → unlock without new SIWE
  const h = resolveAdminPortalGate({
    sessionLoading: false,
    walletReady: true,
    sessionAuthenticated: true,
    sessionWallet: TARGET_LOWER,
    connectedWallet: TARGET,
  });
  assert.equal(h, "AUTHENTICATED_AND_MATCHED");
  assert.equal(adminReconnectUnlocksWithoutSiwe({ previous: d, next: h }), true);

  // I. unauthorized wallet cannot reuse prior admin session
  assert.equal(adminWalletsMatch(TARGET_LOWER, other), false);
  const i = resolveAdminPortalGate({
    sessionLoading: false,
    walletReady: true,
    sessionAuthenticated: true,
    sessionWallet: TARGET_LOWER,
    connectedWallet: other,
  });
  assert.equal(i, "SESSION_WALLET_MISMATCH");
  assert.equal(adminPortalContentVisible(i), false);

  // J. admin mutation controls unavailable while locked
  assert.equal(adminMutationsAllowed(d), false);
  assert.equal(adminMutationsAllowed(e), false);
  assert.equal(adminMutationsAllowed(c), true);

  // K. no authenticated dashboard flash during initial auth loading
  const k = resolveAdminPortalGate({
    sessionLoading: true,
    walletReady: false,
    sessionAuthenticated: true,
    sessionWallet: TARGET_LOWER,
    connectedWallet: TARGET,
  });
  assert.equal(k, "LOADING");
  assertHidden(k);
  const kWallet = resolveAdminPortalGate({
    sessionLoading: false,
    walletReady: false,
    sessionAuthenticated: true,
    sessionWallet: TARGET_LOWER,
    connectedWallet: TARGET,
  });
  assert.equal(kWallet, "LOADING");
  assertHidden(kWallet);
}

async function testSessionCookieLayer() {
  const sid = newAdminSessionId();
  assert.match(sid, /^[0-9a-f]{64}$/);
  const expiresAt = new Date(Date.now() + ADMIN_SESSION_TTL_SECONDS * 1000);
  const opaque = await encodeAdminSessionCookieValue({
    sid,
    wallet: TARGET,
    expiresAt,
    env: {},
  });
  assert.equal(opaque, sid);
  const decodedOpaque = await decodeAdminSessionCookieValue(opaque, {});
  assert.equal(decodedOpaque.ok, true);
  if (decodedOpaque.ok) assert.equal(decodedOpaque.sid, sid);

  const secretEnv = { [ADMIN_SESSION_SECRET_ENV]: "test-admin-session-secret-key-32b" };
  const jwtCookie = await encodeAdminSessionCookieValue({
    sid,
    wallet: TARGET,
    expiresAt,
    env: secretEnv,
  });
  assert.notEqual(jwtCookie, sid);
  const decodedJwt = await decodeAdminSessionCookieValue(jwtCookie, secretEnv);
  assert.equal(decodedJwt.ok, true);
  if (decodedJwt.ok) {
    assert.equal(decodedJwt.sid, sid);
    assert.equal(decodedJwt.wallet, TARGET_LOWER);
  }

  const header = serializeAdminSessionSetCookie(opaque, expiresAt, true);
  const attrs = parseSetCookieNameAndAttrs(header);
  assert.equal(attrs.name, ADMIN_COOKIE);
  assert.equal(attrs.httpOnly, true);
  assert.equal(attrs.secure, true);
  assert.equal(attrs.sameSite?.toLowerCase(), "lax");
  assert.equal(attrs.path, "/");
  assert.equal(attrs.domain, null);
  assert.equal(attrs.maxAge, ADMIN_SESSION_TTL_SECONDS);
  assert.ok(attrs.expires);

  const write = adminSessionCookieWriteOptions(expiresAt, true);
  assert.equal(write.httpOnly, true);
  assert.equal(write.secure, true);
  assert.equal(write.sameSite, "lax");
  assert.equal(write.path, "/");
  assert.equal("domain" in write, false);

  const clear = serializeAdminSessionClearCookies(true);
  assert.equal(clear.length, 2);
  for (const c of clear) {
    const parsed = parseSetCookieNameAndAttrs(c);
    assert.equal(parsed.name, ADMIN_COOKIE);
    assert.equal(parsed.path, "/");
    assert.equal(parsed.httpOnly, true);
    assert.equal(parsed.maxAge, 0);
    assert.equal(parsed.domain, null);
  }
  assert.ok(clear.some((c) => /SameSite=Lax/i.test(c)));
  assert.ok(clear.some((c) => /SameSite=Strict/i.test(c)));

  const missing = await decodeAdminSessionCookieValue(undefined);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.code, "NO_COOKIE");

  const tampered = jwtCookie.slice(0, -4) + "dead";
  const bad = await decodeAdminSessionCookieValue(tampered, secretEnv);
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.ok(bad.code === "BAD_SIGNATURE" || bad.code === "INVALID_SESSION");

  const expiredAt = new Date(Date.now() - 1000);
  const expiredJwt = await signAdminSessionJwt({
    sid,
    wallet: TARGET_LOWER,
    expiresAt: expiredAt,
    secret: new TextEncoder().encode(secretEnv[ADMIN_SESSION_SECRET_ENV]),
  });
  const expiredDecoded = await decodeAdminSessionCookieValue(expiredJwt, secretEnv);
  assert.equal(expiredDecoded.ok, false);

  assert.equal(secureAdminCookies({ NODE_ENV: "production" }), true);
  assert.equal(secureAdminCookies({ VERCEL: "1" }), true);
  assert.equal(secureAdminCookies({ NODE_ENV: "development" }), false);
}

async function testVerifyCookieAuthMeRoundtrip() {
  const { prisma } = await import("@/lib/db");
  const { createSession, lookupAdminFromCookie } = await import("@/lib/admin/auth");
  const { POST: verifyPost } = await import("@/app/api/admin/auth/verify/route");
  const { GET: meGet, DELETE: meDelete } = await import("@/app/api/admin/auth/me/route");
  const { NextRequest } = await import("next/server");
  const { generateSiweNonce } = await import("viem/siwe");

  const fixtureWallet = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
  const fixtureUser = await prisma.adminUser.findUnique({ where: { wallet: fixtureWallet } });
  assert.equal(fixtureUser?.active, true);
  assert.ok(fixtureUser?.roles.includes("SUPER_ADMIN"));

  const created = await createSession(fixtureWallet, { ip: "127.0.0.1", userAgent: "validate-admin-auth" });
  try {
    const header = serializeAdminSessionSetCookie(created.token, created.expiresAt, true);
    const attrs = parseSetCookieNameAndAttrs(header);
    assert.equal(attrs.name, ADMIN_COOKIE);
    assert.equal(attrs.path, "/");
    assert.equal(attrs.httpOnly, true);
    assert.equal(attrs.secure, true);

    const looked = await lookupAdminFromCookie(created.token);
    assert.equal(looked.ok, true);
    if (looked.ok) {
      assert.equal(looked.admin.wallet.toLowerCase(), fixtureWallet);
      assert.ok(looked.admin.roles.includes("SUPER_ADMIN"));
    }
    const me = adminMeFromSession(
      looked.ok ? { wallet: looked.admin.wallet, roles: looked.admin.roles, label: looked.admin.label } : null,
    );
    assert.equal(me.authenticated, true);

    const noCookie = await lookupAdminFromCookie(undefined);
    assert.equal(noCookie.ok, false);
    if (!noCookie.ok) assert.equal(noCookie.code, "NO_COOKIE");

    const expiredSid = newAdminSessionId();
    await prisma.adminSession.create({
      data: { id: expiredSid, wallet: fixtureWallet, expiresAt: new Date(Date.now() - 1000) },
    });
    try {
      const expired = await lookupAdminFromCookie(expiredSid);
      assert.equal(expired.ok, false);
      if (!expired.ok) assert.equal(expired.code, "EXPIRED_SESSION");
    } finally {
      await prisma.adminSession.delete({ where: { id: expiredSid } }).catch(() => undefined);
    }

    const account = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
    assert.equal(account.address.toLowerCase(), fixtureWallet);
    const nonce = generateSiweNonce();
    await prisma.adminNonce.create({ data: { nonce, expiresAt: new Date(Date.now() + 60_000) } });
    const message = buildAdminSiweMessage({
      address: account.address,
      chainId: 46630,
      domain: PREVIEW_HOST,
      uri: PREVIEW_ORIGIN,
      nonce,
    });
    const signature = await account.signMessage({ message });
    const verifyReq = new NextRequest(`${PREVIEW_ORIGIN}/api/admin/auth/verify`, {
      method: "POST",
      headers: {
        host: PREVIEW_HOST,
        "x-forwarded-host": PREVIEW_HOST,
        "x-forwarded-proto": "https",
        "content-type": "application/json",
      },
      body: JSON.stringify({ message, signature }),
    });
    const verifyRes = await verifyPost(verifyReq);
    assert.equal(verifyRes.status, 200, await verifyRes.clone().text());
    const setCookie = verifyRes.headers.getSetCookie?.() ?? [];
    const cookieHeader = setCookie.find((c) => c.startsWith(`${ADMIN_COOKIE}=`)) ?? verifyRes.headers.get("set-cookie");
    assert.ok(cookieHeader, "verify must emit Set-Cookie");
    const cookieAttrs = parseSetCookieNameAndAttrs(cookieHeader!);
    assert.equal(cookieAttrs.name, ADMIN_COOKIE);
    assert.equal(cookieAttrs.httpOnly, true);
    assert.equal(cookieAttrs.path, "/");
    assert.equal(cookieAttrs.domain, null);
    const token = cookieHeader!.slice(ADMIN_COOKIE.length + 1).split(";")[0]!.trim();
    const afterVerify = await lookupAdminFromCookie(token);
    assert.equal(afterVerify.ok, true);
    if (afterVerify.ok) assert.equal(afterVerify.admin.wallet.toLowerCase(), fixtureWallet);

    const meReq = new NextRequest(`${PREVIEW_ORIGIN}/api/admin/auth/me`, {
      headers: { cookie: `${ADMIN_COOKIE}=${token}`, host: PREVIEW_HOST },
    });
    const meRes = await meGet(meReq);
    const meBody = (await meRes.json()) as { authenticated?: boolean; wallet?: string; code?: string };
    assert.equal(meRes.status, 200);
    assert.equal(meBody.authenticated, true);
    assert.equal(meBody.wallet?.toLowerCase(), fixtureWallet);

    const logoutRes = await meDelete(meReq);
    assert.equal(logoutRes.status, 200);
    const logoutCookies = logoutRes.headers.getSetCookie?.() ?? [];
    assert.ok(logoutCookies.some((c) => c.startsWith(`${ADMIN_COOKIE}=`) && /Max-Age=0/i.test(c)));
    const afterLogout = await lookupAdminFromCookie(token);
    assert.equal(afterLogout.ok, false);
  } finally {
    await prisma.adminSession.deleteMany({ where: { wallet: fixtureWallet, userAgent: "validate-admin-auth" } });
    if (created.sid) await prisma.adminSession.delete({ where: { id: created.sid } }).catch(() => undefined);
    await prisma.$disconnect();
  }
}

async function main() {
  testNonceGeneration();
  testValidPreviewSiweMessage();
  testAddressNormalization();
  testDomainAndUriPolicy();
  testPortalAdminDecisions();
  testSessionSecretState();
  testPayloadParser();
  await testSignatureAndSession();
  await testVisibleAuthErrors();
  testNoHardcodedWalletBypass();
  testAdminSessionWalletLock();
  await testSessionCookieLayer();
  await testVerifyCookieAuthMeRoundtrip();
  console.log("validate-admin-auth: PASS");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
