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
import { adminMeFromSession, readAdminSessionJwt, signAdminSessionJwt } from "@/lib/admin/session-token";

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
  assert.equal(cookie.sameSite, "strict");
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
  assert.equal(userMessageForAuthCode("SESSION_CREATION_FAILED"), "Authentication session failed");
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
  const shell = readFileSync(new URL("../components/admin/admin-shell.tsx", import.meta.url), "utf8");
  for (const src of [hook, verify, shell]) {
    assert.doesNotMatch(src, /0xa97f3C59867a243E87A1Fd1D0Dbdf55F08d98BA5/i);
    assert.doesNotMatch(src, /if\s*\(.*wallet.*===/);
  }
  assert.doesNotMatch(hook, /useSignMessage/);
  assert.match(hook, /useWalletClient/);
  assert.match(hook, /signMessage/);
  assert.match(verify, /recoverMessageAddress/);
  assert.match(verify, /adminAction.create/);
  assert.match(verify, /SESSION_CREATION_FAILED/);
  assert.doesNotMatch(verify, /process\.env\.ADMIN_BOOTSTRAP_WALLETS/);
  assert.match(shell, /loginError/);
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
  console.log("validate-admin-auth: PASS");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
