import assert from "node:assert/strict";
import { resolve } from "node:path";
import { mock } from "node:test";
import { pathToFileURL } from "node:url";
import { exportJWK, exportSPKI, generateKeyPair, SignJWT, type JWK, type JWTPayload, type JWTHeaderParameters } from "jose";
import { authenticatedOwnerId, verifyPrivySession } from "../lib/auth/privy-session";

/** Exercise the real remote resolver and JWT verifier; only transport and cache time are mocked. */
export async function validatePrivySessions() {
  const keyA = await generateKeyPair("ES256");
  const keyB = await generateKeyPair("ES256");
  const jwkA = { ...await exportJWK(keyA.publicKey), kid: "A", alg: "ES256", use: "sig" };
  const jwkB = { ...await exportJWK(keyB.publicKey), kid: "B", alg: "ES256", use: "sig" };
  const claims: JWTPayload = {
    sub: "did:privy:alice", sid: "test-session", iss: "privy.io", aud: "runtime-test",
    iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
  };
  const issue = (
    payload: JWTPayload = {},
    key: Parameters<SignJWT["sign"]>[0] = keyA.privateKey,
    header: JWTHeaderParameters = { alg: "ES256", kid: "A" },
  ) => new SignJWT({ ...claims, ...payload }).setProtectedHeader(header).sign(key);
  const validA = await issue();
  const validB = await issue({ sub: "did:privy:bob" }, keyB.privateKey, { alg: "ES256", kid: "B" });
  let keys: JWK[] = [jwkA];
  let serve: () => Response | Promise<Response> = () => Response.json({ keys });
  let requests: { url: string; init?: RequestInit }[] = [];
  let cacheTime = Date.now();
  // No test can send traffic to Privy (or a JWT-supplied URL).
  const fetchMock = mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: input instanceof Request ? input.url : String(input), init });
    return serve();
  });
  const clockMock = mock.method(Date, "now", () => cacheTime);
  let passed = 0;
  const check = async (name: string, run: (env: Record<string, string>) => Promise<void>) => {
    keys = [jwkA];
    serve = () => Response.json({ keys });
    requests = [];
    // Independent server configurations isolate caches between cases. Rotation cases
    // deliberately reuse one URL and the production resolver throughout each case.
    const env = { NEXT_PUBLIC_PRIVY_APP_ID: "runtime-test", PRIVY_JWKS_URL: `https://privy-jwks.test/${passed}/jwks.json` };
    await run(env);
    for (const request of requests) {
      assert.equal(request.url, env.PRIVY_JWKS_URL, "Only the trusted configured URL may be fetched");
      assert.equal(request.init?.redirect, "manual", "Never follow a JWKS redirect");
      assert.equal(new Headers(request.init?.headers).has("authorization"), false, "Do not send tokens to JWKS");
      assert.ok(request.init?.signal, "JWKS requests must have a timeout signal");
    }
    passed += 1;
    console.log(`PASS Privy JWKS: ${name}`);
  };

  try {
    await check("valid ES256 token, owner identity, expiry and cache reuse", async (env) => {
      const session = await verifyPrivySession(validA, env);
      assert.equal(session?.ownerId, authenticatedOwnerId("did:privy:alice"));
      assert.equal(session?.expiresAt.getTime(), claims.exp! * 1000);
      const bob = await verifyPrivySession(await issue({ sub: "did:privy:bob" }), env);
      assert.equal(bob?.ownerId, authenticatedOwnerId("did:privy:bob"));
      assert.notEqual(bob?.ownerId, session?.ownerId);
      assert.equal(requests.length, 1);
    });
    await check("wrong issuer rejected", async (env) => {
      assert.equal(await verifyPrivySession(await issue({ iss: "https://attacker.test" }), env), null);
    });
    await check("wrong audience rejected", async (env) => {
      assert.equal(await verifyPrivySession(await issue({ aud: "another-app" }), env), null);
    });
    await check("expired token rejected", async (env) => {
      assert.equal(await verifyPrivySession(await issue({ exp: claims.iat! - 1 }), env), null);
    });
    await check("unknown kid rejected before and after JWKS refresh", async (env) => {
      assert.equal(await verifyPrivySession(validB, env), null);
      assert.equal(requests.length, 1);
      cacheTime += 30_001;
      assert.equal(await verifyPrivySession(validB, env), null);
      assert.equal(requests.length, 2);
    });
    await check("wrong algorithms rejected even with matching trusted keys", async (env) => {
      const rsa = await generateKeyPair("RS256");
      keys = [{ ...await exportJWK(rsa.publicKey), kid: "rsa", alg: "RS256", use: "sig" }];
      assert.equal(await verifyPrivySession(await issue({}, rsa.privateKey, { alg: "RS256", kid: "rsa" }), env), null);
      assert.equal(await verifyPrivySession(await issue({}, new Uint8Array(32), { alg: "HS256", kid: "A" }), env), null);
      const unsigned = `${Buffer.from(JSON.stringify({ alg: "none", kid: "A" })).toString("base64url")}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.`;
      assert.equal(await verifyPrivySession(unsigned, env), null);
      assert.equal(requests.length, 0);
    });
    await check("multiple JWKS keys selected by kid and signature", async (env) => {
      keys = [jwkB, jwkA];
      assert.equal((await verifyPrivySession(validA, env))?.ownerId, authenticatedOwnerId("did:privy:alice"));
      assert.equal((await verifyPrivySession(validB, env))?.ownerId, authenticatedOwnerId("did:privy:bob"));
      assert.equal(requests.length, 1);
    });
    await check("rotation from A to B refreshes the same cached resolver", async (env) => {
      assert.ok(await verifyPrivySession(validA, env));
      keys = [jwkB];
      // Unknown kids cannot force a fetch during the cooldown.
      assert.equal(await verifyPrivySession(validB, env), null);
      assert.equal(requests.length, 1);
      cacheTime += 30_001;
      assert.ok(await verifyPrivySession(validB, env));
      assert.equal(await verifyPrivySession(validA, env), null);
      assert.equal(requests.length, 2);
    });
    await check("malformed, empty and oversized tokens rejected", async (env) => {
      for (const token of ["", "not-a-jwt", "a.b.c", "own_12345678-1234-1234-1234-123456789abc", "x".repeat(8193)]) {
        assert.equal(await verifyPrivySession(token, env), null);
      }
      assert.equal(requests.length, 0);
    });
    await check("network failure fails closed and a later request can recover", async (env) => {
      serve = () => { throw new TypeError("Synthetic network failure"); };
      assert.equal(await verifyPrivySession(validA, env), null);
      serve = () => Response.json({ keys });
      assert.ok(await verifyPrivySession(validA, env));
      assert.equal(requests.length, 2);
    });
    await check("HTTP failure fails closed", async (env) => {
      serve = () => new Response(null, { status: 503 });
      assert.equal(await verifyPrivySession(validA, env), null);
    });
    await check("redirect fails closed", async (env) => {
      serve = () => new Response(null, { status: 302, headers: { location: "https://attacker.test/jwks.json" } });
      assert.equal(await verifyPrivySession(validA, env), null);
      assert.equal(requests.length, 1);
    });
    await check("malformed JSON and invalid JWKS fail closed", async (env) => {
      for (const body of ["not JSON", "{}", '{"keys":[null]}', '{"keys":[]}']) {
        serve = () => new Response(body, { status: 200 });
        assert.equal(await verifyPrivySession(validA, env), null);
      }
      assert.equal(requests.length, 4);
    });
    await check("fetch timeout fails closed", async (env) => {
      // Keep the test process alive while jose's unref'd timeout signal is pending.
      const keepAlive = setInterval(() => {}, 1000);
      try {
        serve = () => new Promise<Response>((_resolve, reject) => {
          const signal = requests.at(-1)!.init!.signal!;
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
        assert.equal(await verifyPrivySession(validA, env), null);
        assert.equal(requests.at(-1)!.init!.signal!.aborted, true);
      } finally { clearInterval(keepAlive); }
    });
    await check("failed rotation refresh cannot accept an unknown signing key", async (env) => {
      assert.ok(await verifyPrivySession(validA, env));
      cacheTime += 30_001;
      serve = () => { throw new TypeError("Synthetic refresh failure"); };
      assert.equal(await verifyPrivySession(validB, env), null);
      assert.equal(requests.length, 2);
    });
    await check("expired cache never falls back to stale keys after a fetch failure", async (env) => {
      assert.ok(await verifyPrivySession(validA, env));
      cacheTime += 600_001;
      serve = () => { throw new TypeError("Synthetic stale-cache failure"); };
      assert.equal(await verifyPrivySession(validA, env), null);
      assert.equal(requests.length, 2);
    });
    await check("known kid alone cannot authenticate a forged signature or token-supplied key", async (env) => {
      const forged = await issue({}, keyB.privateKey, {
        alg: "ES256", kid: "A", jku: "https://attacker.test/jwks.json",
        x5u: "https://attacker.test/cert", jwk: jwkB,
      });
      assert.equal(await verifyPrivySession(forged, env), null);
      assert.equal(requests.length, 1);
    });
    await check("ambiguous duplicate kid rejected", async (env) => {
      keys = [jwkA, { ...jwkB, kid: "A" }];
      assert.equal(await verifyPrivySession(validA, env), null);
    });
    await check("required claims and Privy subject/session validation retained", async (env) => {
      for (const claim of ["sub", "exp", "iat", "sid", "iss", "aud"]) {
        assert.equal(await verifyPrivySession(await issue({ [claim]: undefined }), env), null);
      }
      assert.equal(await verifyPrivySession(await issue({ sub: "0x" + "a".repeat(40) }), env), null);
      assert.equal(await verifyPrivySession(await issue({ sid: "" }), env), null);
      assert.equal(await verifyPrivySession(await issue({ sid: 123 }), env), null);
    });
    await check("missing configuration fails closed without PEM fallback", async (env) => {
      assert.equal(await verifyPrivySession(validA, { PRIVY_JWKS_URL: env.PRIVY_JWKS_URL, PRIVY_APP_ID: "runtime-test" }), null);
      assert.equal(await verifyPrivySession(validA, { NEXT_PUBLIC_PRIVY_APP_ID: "runtime-test" }), null);
      assert.equal(await verifyPrivySession(validA, { NEXT_PUBLIC_PRIVY_APP_ID: "runtime-test", PRIVY_VERIFICATION_KEY: await exportSPKI(keyA.publicKey) }), null);
      assert.equal(requests.length, 0);
    });
    await check("invalid or non-HTTPS JWKS configuration rejected before fetch", async (env) => {
      for (const url of ["", "not a URL", "http://privy-jwks.test/jwks.json", "file:///tmp/jwks.json", "https://user:password@privy-jwks.test/jwks.json", "https://privy-jwks.test/jwks.json#fragment"]) {
        assert.equal(await verifyPrivySession(validA, { ...env, PRIVY_JWKS_URL: url }), null);
      }
      assert.equal(requests.length, 0);
    });
    await check("concurrent verifications coalesce the initial fetch", async (env) => {
      const results = await Promise.all(Array.from({ length: 8 }, () => verifyPrivySession(validA, env)));
      assert.ok(results.every((session) => session?.ownerId === authenticatedOwnerId("did:privy:alice")));
      assert.equal(requests.length, 1);
    });
    console.log(`PASS ${passed} Privy JWKS checks; generated keys, mocked transport, no live credentials or services`);
  } finally {
    fetchMock.mock.restore();
    clockMock.mock.restore();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  validatePrivySessions().catch((error) => { console.error(error); process.exitCode = 1; });
}
