/** Offline hosted-intelligence BFF contract/security tests. No real network, DB, or deploy. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  callIntelligenceApi,
  intelligenceApiConfigured,
  intelligenceBackendMode,
  intelligenceUnavailableMessage,
  probeIntelligenceHealth,
  proxyIntelligenceRequest,
  responseLeaksSecrets,
  sanitizeIntelligenceProxyBody,
} from "../lib/intelligence/hosted";
import { intelligenceDatabaseUrl } from "../lib/intelligence/evidence/database";
import { discoveryReadUrl } from "../lib/intelligence/evidence/discovery-read";

const token = "fixture-intelligence-bearer-never-public-1234567890";
const previewHost = "pairfi-git-phase7.vercel.app";

test("hosted backend stays unconfigured by default and fails closed", () => {
  assert.equal(intelligenceApiConfigured({}), false);
  assert.equal(intelligenceBackendMode({ VERCEL: "1" }), "unavailable");
  assert.equal(intelligenceBackendMode({ VERCEL: "1", PAIRFI_INTELLIGENCE_API_URL: "https://intel.example", PAIRFI_INTELLIGENCE_API_TOKEN: "short" }), "unavailable");
  assert.equal(
    intelligenceBackendMode({
      VERCEL: "1",
      PAIRFI_INTELLIGENCE_API_URL: "https://intel.example",
      PAIRFI_INTELLIGENCE_API_TOKEN: token,
    }),
    "remote-https",
  );
  assert.equal(
    intelligenceBackendMode({
      INTELLIGENCE_DATABASE_URL: "postgresql://pairfi_evidence@127.0.0.1:54329/pairfi_evidence_dev",
    }),
    "local-db",
  );
  assert.match(intelligenceUnavailableMessage("unavailable"), /not configured/);
});

test("URL guards still refuse DB opens on Vercel even when remote is configured", () => {
  const env = {
    VERCEL: "1",
    PAIRFI_INTELLIGENCE_API_URL: "https://intel.example",
    PAIRFI_INTELLIGENCE_API_TOKEN: token,
    INTELLIGENCE_DATABASE_URL: "postgresql://pairfi_evidence@127.0.0.1:54329/pairfi_evidence_dev",
    DISCOVERY_DATABASE_URL: "postgresql://pairfi_evidence_read@127.0.0.1:5432/pairfi",
  };
  assert.throws(() => intelligenceDatabaseUrl(env), /Hosted Preview cannot open the investigation database/);
  assert.throws(() => discoveryReadUrl(env), /Hosted Preview cannot open the Discovery database/);
});

test("HTTPS client attaches server bearer, owner header, and refuses secrets in body sanitizer", async () => {
  const calls: Array<{ url: string; headers: Headers; init?: RequestInit }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    calls.push({ url: String(input), headers, init });
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.redirect, "error");
    assert.equal(headers.get("authorization"), `Bearer ${token}`);
    assert.equal(headers.get("x-pairfi-agent-owner"), "did:privy:owner-a");
    assert.equal(headers.get("x-owner-id"), null);
    return Response.json({ ok: true, executionAllowed: false, researchOnly: true, note: `leak ${token}` });
  };

  const result = await callIntelligenceApi({
    method: "GET",
    path: "/api/intelligence/investigations",
    previewHost,
    ownerId: "did:privy:owner-a",
    env: {
      PAIRFI_INTELLIGENCE_API_URL: "https://intel.fixture.invalid",
      PAIRFI_INTELLIGENCE_API_TOKEN: token,
    },
    fetchImpl,
  });
  assert.equal(result.status, 200);
  assert.equal(calls.length, 1);
  assert.match(calls[0]!.url, /^https:\/\/intel\.fixture\.invalid\/api\/intelligence\/investigations$/);

  const sanitized = sanitizeIntelligenceProxyBody(result.body, [token]);
  assert.equal((sanitized as { code?: string }).code, "INTELLIGENCE_UNSAFE_PAYLOAD");
  assert.equal(responseLeaksSecrets(JSON.stringify(sanitized), [token]), false);
});

test("proxy fails closed when unconfigured and when backend is down", async () => {
  const missing = await proxyIntelligenceRequest({
    method: "GET",
    path: "/api/intelligence/investigations",
    previewHost,
    ownerId: "owner-a",
    env: { VERCEL: "1" },
  });
  assert.equal(missing.status, 503);
  assert.equal((missing.body as { executionAllowed: boolean }).executionAllowed, false);

  const down = await proxyIntelligenceRequest({
    method: "GET",
    path: "/api/intelligence/investigations",
    previewHost,
    ownerId: "owner-a",
    env: {
      VERCEL: "1",
      PAIRFI_INTELLIGENCE_API_URL: "https://intel.fixture.invalid",
      PAIRFI_INTELLIGENCE_API_TOKEN: token,
    },
    fetchImpl: async () => {
      throw new Error("network down");
    },
  });
  assert.equal(down.status, 503);
  assert.equal((down.body as { code?: string }).code, "INTELLIGENCE_API_UNAVAILABLE");
});

test("health probe distinguishes local, unavailable, and remote outcomes", async () => {
  const local = await probeIntelligenceHealth({
    previewHost,
    env: { INTELLIGENCE_DATABASE_URL: "postgresql://pairfi_evidence@127.0.0.1:54329/pairfi_evidence_dev" },
  });
  assert.equal(local.ok, true);
  assert.equal(local.mode, "local-db");
  assert.equal(local.executionAllowed, false);

  const unavailable = await probeIntelligenceHealth({ previewHost, env: { VERCEL: "1" } });
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.mode, "unavailable");

  const remoteOk = await probeIntelligenceHealth({
    previewHost,
    env: {
      VERCEL: "1",
      PAIRFI_INTELLIGENCE_API_URL: "https://intel.fixture.invalid",
      PAIRFI_INTELLIGENCE_API_TOKEN: token,
    },
    fetchImpl: async () => Response.json({ ok: true }),
  });
  assert.equal(remoteOk.ok, true);
  assert.equal(remoteOk.mode, "remote-https");

  const remoteBad = await probeIntelligenceHealth({
    previewHost,
    env: {
      VERCEL: "1",
      PAIRFI_INTELLIGENCE_API_URL: "https://intel.fixture.invalid",
      PAIRFI_INTELLIGENCE_API_TOKEN: token,
    },
    fetchImpl: async () => Response.json({ error: "down" }, { status: 503 }),
  });
  assert.equal(remoteBad.ok, false);
});

test("source contracts keep browsers on app origin and refuse autonomous trading", () => {
  const client = readFileSync(new URL("../lib/intelligence/hosted/client.ts", import.meta.url), "utf8");
  const proxy = readFileSync(new URL("../lib/intelligence/hosted/proxy.ts", import.meta.url), "utf8");
  const healthRoute = readFileSync(new URL("../app/api/intelligence/health/route.ts", import.meta.url), "utf8");
  const currentState = readFileSync(new URL("../docs/intelligence/PHASE7_INTEGRATED_CURRENT_STATE.md", import.meta.url), "utf8");
  assert.match(client, /server-only/);
  assert.match(proxy, /Browser stays on the PairFi app origin/);
  assert.equal(/signTransaction|sendTransaction|privateKey|autonomousTrading\s*:\s*true/.test(client + proxy), false);
  assert.match(healthRoute, /probeIntelligenceHealth/);
  assert.match(currentState, /[Uu]nconfigured by default/);
  assert.match(currentState, /fail closed/i);
});

console.log("PASS validate-intelligence-hosted-transport");
