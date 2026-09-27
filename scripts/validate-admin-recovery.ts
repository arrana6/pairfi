/** Integration tests: disposable loopback PostgreSQL, real SIWE signatures, controlled RPC role responses. */
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { keccak256, toBytes, zeroHash, type Address } from "viem";
import { generateSiweNonce } from "viem/siwe";
import { NextRequest } from "next/server";
import { buildAdminSiweMessage } from "@/lib/admin/siwe";
import { ADMIN_CHAIN_ID, ON_CHAIN_ROLES, hasAdminPermission, permissionsFromChain, type OnChainRoles } from "@/lib/admin/roles";
import { resolveAdminPortalGate, adminMutationsAllowed } from "@/lib/admin/portal-gate";
import { nativeDatabaseUrl } from "@/lib/native-database";

async function main() {
  // Never execute this write-enabled test against a shared/native database.
  const url = new URL(process.env.PAIRFI_ADMIN_TEST_DATABASE_URL ?? "");
  assert.equal(url.hostname, "127.0.0.1"); assert.equal(url.port, "54790"); assert.equal(url.pathname, "/pairfi_admin_recovery_test");
  process.env.DATABASE_URL = url.toString();
  process.env.PAIRFI_NATIVE_DATABASE_URL = url.toString();
  process.env.NEXT_PUBLIC_CHAIN_ID = "46630";
  process.env.NEXT_PUBLIC_RPC_URL = "http://127.0.0.1:1"; // Unmocked RPC calls must fail, never reach a live chain.
  delete process.env.NATIVE_RPC_URL;
  const { prisma } = await import("@/lib/db");
  const { publicClient } = await import("@/lib/admin/authority.server");
  const { lookupAdminFromCookie, createSession } = await import("@/lib/admin/auth");
  const { adminRoute } = await import("@/lib/admin/route");
  const { POST: verify } = await import("@/app/api/admin/auth/verify/route");
  const { POST: nonceRoute } = await import("@/app/api/admin/auth/nonce/route");
  const { GET: me, DELETE: logout } = await import("@/app/api/admin/auth/me/route");
  const { POST: saveUser, GET: users } = await import("@/app/api/admin/users/route");
  const primary = privateKeyToAccount(generatePrivateKey());
  const backup = privateKeyToAccount(generatePrivateKey());
  const outsider = privateKeyToAccount(generatePrivateKey());
  const operator = privateKeyToAccount(generatePrivateKey());
  const walletRoles = new Map<string, Set<string>>([
    [primary.address.toLowerCase(), new Set(ON_CHAIN_ROLES)],
    [backup.address.toLowerCase(), new Set(["DEFAULT_ADMIN_ROLE"])],
    [operator.address.toLowerCase(), new Set(["OPERATIONS_ROLE"])],
  ]);
  const roleNames = new Map(ON_CHAIN_ROLES.map((role) => [role === "DEFAULT_ADMIN_ROLE" ? zeroHash : keccak256(toBytes(role)), role]));
  let rpcChain = 46630;
  let rpcFailure = false;
  Object.assign(publicClient, {
    getChainId: async () => rpcChain,
    getBlockNumber: async () => 100n,
    readContract: async ({ address, functionName, args, blockNumber }: { address: Address; functionName: string; args: readonly [string, string | bigint]; blockNumber: bigint }) => {
      assert.equal(address.toLowerCase(), "0xb89ea878df9d7329b83c5a5dd2556fb8cea94b2f");
      assert.equal(blockNumber, 100n);
      if (rpcFailure) throw new Error("RPC unavailable");
      const role = roleNames.get(args[0] as `0x${string}`)!;
      if (functionName === "getRoleMemberCount") return BigInt([...walletRoles.values()].filter((r) => r.has(role)).length);
      if (functionName === "getRoleMember") return [...walletRoles.entries()].filter(([, r]) => r.has(role))[Number(args[1])][0];
      assert.equal(functionName, "hasRole");
      return walletRoles.get(String(args[1]).toLowerCase())?.has(role) ?? false;
    },
  });
  const origin = "http://127.0.0.1:4197";
  const request = (path: string, cookie?: string, body?: unknown) => new NextRequest(`${origin}${path}`, {
    method: body ? "POST" : "GET",
    headers: { host: "127.0.0.1:4197", "x-forwarded-proto": "http", ...(cookie ? { cookie: `pairfi_admin=${cookie}` } : {}), "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  async function signedRequest(account = primary, chainId = 46630) {
    const nonce = generateSiweNonce();
    await prisma.adminNonce.create({ data: { nonce, expiresAt: new Date(Date.now() + 60_000) } });
    const message = buildAdminSiweMessage({ address: account.address, chainId, domain: "127.0.0.1:4197", uri: origin, nonce });
    const signature = await account.signMessage({ message });
    return { nonce, request: () => request("/api/admin/auth/verify", undefined, { message, signature }) };
  }
  const tokenFrom = (res: Response) => res.headers.get("set-cookie")!.split(";")[0].slice("pairfi_admin=".length);
  const pass = (label: string) => console.log(`PASS ${label}`);
  try {
    const first = await signedRequest();
    assert.equal(await prisma.adminUser.findUnique({ where: { wallet: primary.address.toLowerCase() } }), null);
    const firstResponse = await verify(first.request());
    assert.equal(firstResponse.status, 200, await firstResponse.clone().text());
    const token = tokenFrom(firstResponse);
    const profile = await prisma.adminUser.findUniqueOrThrow({ where: { wallet: primary.address.toLowerCase() } });
    assert.deepEqual(profile.roles, []);
    assert.equal((await me(request("/api/admin/auth/me", token))).status, 200);
    pass("authorized wallet signs in without a preexisting admin row; roles come from chain");

    await prisma.adminUser.update({ where: { wallet: profile.wallet }, data: { active: false, roles: ["SUPPORT"], label: "Supplemental label" } });
    const identity = await lookupAdminFromCookie(token);
    assert.ok(identity.ok);
    if (identity.ok) { assert.ok(identity.admin.roles.includes("SUPER_ADMIN")); assert.equal(identity.admin.label, "Supplemental label"); }
    pass("stale metadata neither removes nor adds on-chain authority");

    const replay = await verify(first.request()); assert.equal(replay.status, 401);
    const race = await signedRequest();
    const attempts = await Promise.all([verify(race.request()), verify(race.request())]);
    assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 401]);
    pass("nonce replay and simultaneous double use denied by real database transaction");

    await prisma.adminUser.create({ data: { wallet: outsider.address.toLowerCase(), roles: ["SUPER_ADMIN"], active: true } });
    const outside = await signedRequest(outsider);
    assert.equal((await verify(outside.request())).status, 403);
    pass("unauthorized and social/embedded wallet denied even with a SUPER_ADMIN database row");
    assert.equal((await me(request("/api/admin/auth/me"))).status, 401);
    pass("no wallet proof/session denied");

    const wrong = await signedRequest(primary, 4663); assert.equal((await verify(wrong.request())).status, 400);
    rpcChain = 4663;
    assert.equal((await me(request("/api/admin/auth/me", token))).status, 503);
    rpcChain = ADMIN_CHAIN_ID;
    rpcFailure = true;
    assert.equal((await me(request("/api/admin/auth/me", token))).status, 503);
    rpcFailure = false;
    pass("wrong SIWE chain, wrong RPC chain and failed role reads deny; no DB privilege fallback");

    const backupLogin = await signedRequest(backup); const backupResponse = await verify(backupLogin.request());
    assert.equal(backupResponse.status, 200);
    const backupMe = await (await me(request("/api/admin/auth/me", tokenFrom(backupResponse)))).json();
    assert.deepEqual(backupMe.roles, ["SUPER_ADMIN"]); assert.equal(backupMe.onChainRoles.FEE_MANAGER_ROLE, false);
    const list = await (await users(request("/api/admin/users", token), undefined)).json();
    assert.ok(list.users.some((u: {wallet: string}) => u.wallet.toLowerCase() === backup.address.toLowerCase()));
    pass("backup DEFAULT_ADMIN visible without invented operational roles");

    let calls = 0;
    const restricted = adminRoute(["RISK_MANAGER"], async () => { calls++; return Response.json({ ok: true }); });
    const opLogin = await signedRequest(operator); const opRes = await verify(opLogin.request()); assert.equal(opRes.status, 200);
    assert.equal((await restricted(request("/api/admin/risk", tokenFrom(opRes)), undefined)).status, 403); assert.equal(calls, 0);
    assert.equal((await restricted(request("/api/admin/risk", token), undefined)).status, 200); assert.equal(calls, 1);
    walletRoles.delete(primary.address.toLowerCase());
    assert.equal((await restricted(request("/api/admin/risk", token), undefined)).status, 401); assert.equal(calls, 1);
    walletRoles.set(primary.address.toLowerCase(), new Set(ON_CHAIN_ROLES));
    assert.equal((await saveUser(request("/api/admin/users", token, { wallet: outsider.address, roles: ["SUPER_ADMIN"] }), undefined)).status, 400);
    pass("server middleware checks current action role on every request; revocation and role-edit payloads denied");

    const gate = { sessionLoading: false, walletReady: true, sessionAuthenticated: true, sessionWallet: primary.address, connectedWallet: primary.address, connectedChainId: 46630, expectedChainId: 46630 };
    assert.equal(resolveAdminPortalGate(gate), "AUTHENTICATED_AND_MATCHED");
    for (const connectedChainId of [4663, 1, undefined]) { const state = resolveAdminPortalGate({...gate, connectedChainId}); assert.equal(state, "WRONG_CHAIN"); assert.equal(adminMutationsAllowed(state), false); }
    assert.equal(resolveAdminPortalGate({...gate, connectedWallet: undefined}), "SESSION_LOCKED_WALLET_DISCONNECTED");
    assert.equal(resolveAdminPortalGate({...gate, connectedWallet: outsider.address}), "SESSION_WALLET_MISMATCH");
    pass("connected account and network changes lock portal and controls");

    await logout(request("/api/admin/auth/me", token)); assert.equal((await lookupAdminFromCookie(token)).ok, false);
    pass("logout revokes the persisted session");
    assert.equal(nativeDatabaseUrl({ PAIRFI_NATIVE_DATABASE_URL: "postgresql://localhost/native", DATABASE_URL: "postgresql://localhost/legacy", DISCOVERY_DATABASE_URL: "postgresql://localhost/discovery" }), "postgresql://localhost/native");
    assert.equal(nativeDatabaseUrl({DATABASE_URL:"postgresql://localhost/native"}), "postgresql://localhost/native");
    assert.throws(() => nativeDatabaseUrl({DATABASE_URL:"discovery",DISCOVERY_DATABASE_URL:"discovery"}));
    assert.throws(() => nativeDatabaseUrl({DISCOVERY_DATABASE_URL:"discovery"}));
    const noRoles = Object.fromEntries(ON_CHAIN_ROLES.map((r) => [r, false])) as OnChainRoles;
    assert.equal(hasAdminPermission(noRoles), false); assert.deepEqual(permissionsFromChain(noRoles), []);
    pass("native database configuration never falls back to discovery");

    // Force storage failure with a transaction-local schema rename, restored before cleanup.
    await prisma.$executeRawUnsafe('ALTER TABLE "AdminNonce" RENAME TO "AdminNonceUnavailable"');
    try { const unavailable = await nonceRoute(request("/api/admin/auth/nonce")); assert.equal(unavailable.status, 503); assert.equal((await unavailable.json()).code, "ADMIN_STORAGE_UNAVAILABLE"); }
    finally { await prisma.$executeRawUnsafe('ALTER TABLE "AdminNonceUnavailable" RENAME TO "AdminNonce"'); }
    pass("storage outage produces an explicit 503 without a sign-in challenge");

    const rollbackNonce = generateSiweNonce();
    await prisma.adminNonce.create({data:{nonce:rollbackNonce,expiresAt:new Date(Date.now()+60_000)}});
    await prisma.$executeRawUnsafe('ALTER TABLE "AdminSession" RENAME TO "AdminSessionUnavailable"');
    try { await assert.rejects(createSession(primary.address, {}, rollbackNonce)); }
    finally { await prisma.$executeRawUnsafe('ALTER TABLE "AdminSessionUnavailable" RENAME TO "AdminSession"'); }
    assert.equal((await prisma.adminNonce.findUniqueOrThrow({where:{nonce:rollbackNonce}})).wallet,null);
    pass("failed session creation rolls back nonce consumption");
  } finally {
    // All data is in the explicitly guarded disposable test database.
    await prisma.$disconnect();
  }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
