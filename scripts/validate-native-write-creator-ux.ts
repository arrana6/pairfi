import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  hostedNativeUnavailableResponse,
  nativeApiProxyConfigured,
  shouldRefuseHostedLocalNative,
  withNativeApi,
} from "../lib/native-api";

async function main() {
const read = (p: string) => readFileSync(p, "utf8");

assert.equal(nativeApiProxyConfigured({}), false);
assert.equal(nativeApiProxyConfigured({ PAIRFI_NATIVE_API_URL: "https://native.example", PAIRFI_NATIVE_API_TOKEN: "x".repeat(64) }), true);
assert.equal(nativeApiProxyConfigured({ PAIRFI_NATIVE_API_URL: "http://native.example", PAIRFI_NATIVE_API_TOKEN: "x".repeat(64) }), false);
assert.equal(nativeApiProxyConfigured({ PAIRFI_NATIVE_API_URL: "https://native.example", PAIRFI_NATIVE_API_TOKEN: "short" }), false);
assert.equal(shouldRefuseHostedLocalNative({ VERCEL: "1" }), true);
assert.equal(shouldRefuseHostedLocalNative({}), false);
assert.equal(
  shouldRefuseHostedLocalNative({
    VERCEL: "1",
    PAIRFI_NATIVE_API_URL: "https://native.example",
    PAIRFI_NATIVE_API_TOKEN: "x".repeat(64),
  }),
  false,
);

const refused = await hostedNativeUnavailableResponse().json();
assert.equal(refused.code, "NATIVE_API_NOT_CONFIGURED");
assert.doesNotMatch(refused.error, /Neon/i);

process.env.VERCEL = "1";
delete process.env.PAIRFI_NATIVE_API_URL;
delete process.env.PAIRFI_NATIVE_API_TOKEN;
const { POST } = await import("../app/api/launch/metadata/route");
const { GET } = await import("../app/api/creator/[wallet]/route");
const creatorWallet = `0x${"a".repeat(40)}`;
const save = await POST(
  new Request("https://pairfi-git-integration-pairfi-v1-final-me-deb8.vercel.app/api/launch/metadata", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ creator: creatorWallet, name: "Preview Token", symbol: "PVW" }),
  }) as never,
);
assert.equal(save.status, 503);
assert.equal((await save.json()).code, "NATIVE_API_NOT_CONFIGURED");
const creator = await GET(new Request(`https://preview.example/api/creator/${creatorWallet}`), {
  params: Promise.resolve({ wallet: creatorWallet }),
});
assert.equal(creator.status, 503);
assert.equal((await creator.json()).code, "NATIVE_API_NOT_CONFIGURED");

let localCalls = 0;
const handler = withNativeApi(async () => {
  localCalls++;
  return Response.json({ local: true });
});
process.env.PAIRFI_NATIVE_API_URL = "https://native.example";
process.env.PAIRFI_NATIVE_API_TOKEN = "x".repeat(64);
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  assert.equal(String(input), "https://native.example/api/launch/metadata");
  const headers = new Headers(init?.headers);
  assert.equal(headers.get("authorization"), `Bearer ${"x".repeat(64)}`);
  return Response.json({ metadataURI: "pairfi://meta/test" });
};
try {
  const proxied = await handler(
    new Request("https://preview.example/api/launch/metadata", {
      method: "POST",
      body: JSON.stringify({ creator: creatorWallet, name: "Preview Token", symbol: "PVW" }),
    }),
  );
  assert.equal(proxied.status, 200);
  assert.equal(localCalls, 0);
  assert.deepEqual(await proxied.json(), { metadataURI: "pairfi://meta/test" });
} finally {
  globalThis.fetch = originalFetch;
  delete process.env.PAIRFI_NATIVE_API_URL;
  delete process.env.PAIRFI_NATIVE_API_TOKEN;
  delete process.env.VERCEL;
}

const wizard = read("components/launch-wizard.tsx");
assert.match(wizard, /useTransactionWallet/);
assert.match(wizard, /saveTokenDetails/);
assert.match(wizard, /ApiError/);
assert.match(wizard, /Save token details/);
assert.doesNotMatch(wizard, /alert\("Could not save token details/);

const access = read("components/creator-access.tsx");
assert.match(access, /temporarily unavailable/);
assert.match(access, /useCreator\(wallet\)/);
assert.doesNotMatch(access, /usePrivy|email identity|google identity/i);

const menu = read("components/wallet-button.tsx");
assert.match(menu, /Portfolio/);
assert.match(menu, /CreatorAccountLinks/);
assert.match(menu, /Sign out/);
assert.doesNotMatch(read("components/site-header.tsx"), /label: "Creator"/);

assert.match(read("app/(public)/portfolio/page.tsx"), /useTransactionWallet/);
assert.match(read("app/(public)/creator/page.tsx"), /useTransactionWallet/);
assert.match(read("app/(public)/tokens/[address]/page.tsx"), /useTransactionWallet/);
assert.match(read("components/creator-account-links.tsx"), /useCreator\(wallet\)/);
assert.doesNotMatch(read("components/creator-account-links.tsx"), /usePrivy/);
assert.match(read("components/providers.tsx"), /isAdminPath/);
assert.match(read("components/public-docs.tsx"), /Preview-domain limitation/);

console.log("PASS hosted native write fail-closed, creator wallet detection, account menu, active wallet consistency");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
