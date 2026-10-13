/** Read-only real-upstream timing probe. Never records headers, credentials or exception messages. */
import { writeFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/terminal/markets/route";
import { oracleRead } from "@/lib/discovery/remote";
import { readNativeJson } from "@/lib/native-api";
import type { HomeMarketsResult } from "@/lib/home/markets";

const host = "pairfi-git-integration-pairfi-terminal-next-me-deb8.vercel.app";
const originalFetch = globalThis.fetch;
const records: unknown[] = [];
const output = process.argv[2];
let calls: Record<string, unknown>[] = [];
let requestStart = 0;
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  const start = performance.now();
  const call: Record<string, unknown> = { source: url.origin === new URL(process.env.PAIRFI_NATIVE_API_URL!).origin ? "native" : "discovery",
    path: url.pathname + url.search, startMs: Math.round(start - requestStart),
    body: init?.body ? JSON.parse(String(init.body)) : undefined };
  calls.push(call);
  try {
    const response = await originalFetch(input, init);
    call.headersMs = Math.round(performance.now() - start); call.status = response.status;
    const json = response.json.bind(response);
    response.json = async () => {
      try { return await json(); }
      finally { call.totalMs = Math.round(performance.now() - start); }
    };
    return response;
  } catch (error) {
    call.failure = error instanceof Error ? error.name : "Error";
    call.totalMs = Math.round(performance.now() - start);
    throw error;
  }
};
async function run(name: string, fn: () => Promise<unknown>) {
  calls = []; requestStart = performance.now();
  let body: (Partial<HomeMarketsResult> & { httpStatus?: number }) | undefined; let failure: string | undefined;
  try { body = await fn() as typeof body; } catch (e) { failure = e instanceof Error ? e.name : "Error"; }
  const nativeRequested = calls.some(call => call.source === "native") || Boolean(body?.nativeError);
  const discoveryRequested = calls.some(call => call.source === "discovery") || Boolean(body?.discoveryError);
  const nativeFailed = nativeRequested && (!body || Boolean(body.nativeError));
  const discoveryFailed = discoveryRequested && (!body || Boolean(body.discoveryError));
  const unavailable = (nativeRequested || discoveryRequested) &&
    (!nativeRequested || nativeFailed) && (!discoveryRequested || discoveryFailed);
  const record = { name, timestamp: new Date().toISOString(), totalMs: Math.round(performance.now() - requestStart),
    status: body?.httpStatus ?? calls.at(-1)?.status, nativeOutcome: nativeRequested ? body?.nativeError ?? (nativeFailed ? "unavailable" : "available") : "not-requested",
    discoveryOutcome: discoveryRequested ? body?.discoveryError ?? (discoveryFailed ? "unavailable" : "available") : "not-requested",
    nativeCount: body?.markets?.filter(m => m.source === "pairfi").length,
    discoveryCount: body?.markets?.filter(m => m.source === "discovery").length,
    availability: unavailable ? "unavailable" : nativeFailed || discoveryFailed ? "partial" : failure ? "failed" : "full",
    failure, calls, body };
  records.push(record);
  writeFileSync(output, JSON.stringify(records, null, 2) + "\n");
  console.log(JSON.stringify({ ...record, body: undefined }));
}
async function route(query = "") {
  const response = await GET(new NextRequest(`https://${host}/api/terminal/markets${query}`));
  return { ...await response.json(), httpStatus: response.status };
}
async function main() {
  if (!output) throw new Error("Evidence output required");
  if (Object.keys(process.env).some(k => k.includes("DATABASE_URL"))) throw new Error("DB URLs must be absent");
  if (process.argv.includes("--repeat")) {
    for (let i = 1; i <= 20; i++) await run(`mixed-${i}`, () => route());
  } else if (process.argv.includes("--acceptance")) {
    await run("native-only", () => route("?venue=pairfi"));
    await run("small-mixed-volume", () => route("?board=volume&limit=8"));
    await run("native-page-1", () => route("?venue=pairfi&limit=3"));
    await run("native-page-2", () => route("?venue=pairfi&offset=3&limit=3"));
    for (const venue of ["uniswap-v2", "uniswap-v4"]) {
      await run(`discovery-only-${venue}`, () => route(`?venue=${venue}&limit=3`));
      await run(`discovery-page-2-${venue}`, () => route(`?venue=${venue}&offset=3&limit=3`));
    }
  } else {
    await run("native-source", () => readNativeJson("/api/home/markets?venue=pairfi&limit=50", host));
    for (let i = 1; i <= 3; i++) await run(`mixed-${i}`, () => route());
    for (const venue of ["uniswap-v2", "uniswap-v4"]) {
      await run(`direct-list-${venue}`, () => oracleRead(`markets?venue=${venue}&limit=3`));
      await run(`home-${venue}`, () => route(`?venue=${venue}&limit=3`));
    }
    for (const limit of [3, 10, 20, 25]) await run(`discovery-home-${limit}`, () => oracleRead("home", { board: "all", venue: "all", offset: 0, limit, nativeRows: [] }));
  }
}
main().catch(e => { console.error(e instanceof Error ? e.name : "Error"); process.exitCode = 1; }).finally(() => { globalThis.fetch = originalFetch; });
