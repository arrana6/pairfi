/**
 * Admin SIWE login invariants. No private keys of user wallets; local throwaway accounts only.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { generateSiweNonce, parseSiweMessage, validateSiweMessage } from "viem/siwe";
import { verifyMessage, type Hex } from "viem";
import {
  ADMIN_NONCE_PATTERN,
  ADMIN_SIWE_STATEMENT,
  AdminLoginError,
  adminSessionCookieOptions,
  assertMatchingSiweAddress,
  buildAdminSiweMessage,
  checksumAdminWallet,
  evaluatePortalAdmin,
  mapAdminLoginError,
  normalizeAdminWallet,
  requestAdminWalletSignature,
  siweDomainAllowed,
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
}

function testValidSiweMessage() {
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
}

function testAddressNormalization() {
  assert.equal(normalizeAdminWallet(TARGET), TARGET_LOWER);
  assert.equal(checksumAdminWallet(TARGET_LOWER), TARGET);
}

function testDomainPolicy() {
  const preview = headers({ host: PREVIEW_HOST });
  assert.equal(siweDomainAllowed(PREVIEW_HOST, preview), true);
  assert.equal(siweDomainAllowed(PREVIEW_HOST, headers({ "x-forwarded-host": PREVIEW_HOST })), true);
  assert.equal(siweDomainAllowed("localhost:4174", preview), false);
  assert.equal(siweDomainAllowed("pairfi.vercel.app", preview), false);
  assert.equal(siweDomainAllowed("evil.example", preview), false);
  assert.equal(siweDomainAllowed(undefined, preview), false);
  const local = headers({ host: "127.0.0.1:4174" });
  assert.equal(siweDomainAllowed("127.0.0.1:4174", local), true);
  assert.equal(siweDomainAllowed(PREVIEW_HOST, local), false);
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
    assert.equal(unknown.message, "This wallet is not an authorized admin");
  }

  const inactive = evaluatePortalAdmin(TARGET, {
    wallet: TARGET_LOWER,
    active: false,
    roles: ["SUPER_ADMIN"],
  });
  assert.equal(inactive.ok, false);
  if (!inactive.ok) assert.equal(inactive.message, "This wallet is not an authorized admin");

  const other = evaluatePortalAdmin("0x0000000000000000000000000000000000000001", {
    wallet: TARGET_LOWER,
    active: true,
    roles: ["SUPER_ADMIN"],
  });
  assert.equal(other.ok, false);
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

  const signature = await requestAdminWalletSignature({
    walletClient: { signMessage: (args) => account.signMessage({ message: args.message }) },
    address: account.address,
    message,
  });
  assert.match(signature, /^0x[0-9a-fA-F]+$/);
  const recoveredOk = await verifyMessage({ address: account.address, message, signature });
  assert.equal(recoveredOk, true);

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

async function testSignatureInvocationFailureIsVisible() {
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
  assert.equal(mapAdminLoginError(new AdminLoginError("Unable to request wallet signature.", "no_wallet_client")), "Unable to request wallet signature.");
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
  assert.match(shell, /loginError/);
}

async function main() {
  testNonceGeneration();
  testValidSiweMessage();
  testAddressNormalization();
  testDomainPolicy();
  testPortalAdminDecisions();
  await testSignatureAndSession();
  await testSignatureInvocationFailureIsVisible();
  testNoHardcodedWalletBypass();
  console.log("validate-admin-auth: PASS");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
