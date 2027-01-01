/**
 * Offline contract tests for the Discovery API repair (P1-P4). Run with:
 *   node --import tsx --test scripts/validate-discovery-api-contract.ts
 *
 * Nothing here opens a socket, a database, a token file or a service:
 *  - the request handler (scripts/discovery-api/handler.ts) is driven with fake request/response objects,
 *    a fake pool (max one client, like the real pool) and a fake query module;
 *  - the real scripts/discovery-api/queries.ts is driven with a fake node-postgres handle that answers by SQL
 *    text. db.ts is loaded only for its pure helpers; PAIRFI_API_DB_CONFIG points at a throwaway file and no
 *    connection is ever made.
 * Time-dependent assertions use fixed historical fixtures (the 24 Nov snapshot) against the live clock.
 */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { before, describe, it } from "node:test";

process.env.TZ = "UTC";
const configDir = mkdtempSync(join(tmpdir(), "pairfi-api-contract-"));
const configPath = join(configDir, "postgres.json");
writeFileSync(configPath, JSON.stringify({ user: "fixture", password: "fixture", database: "fixture" }));
process.env.PAIRFI_API_DB_CONFIG = configPath;
delete process.env.VERCEL;

const TOKEN = "t".repeat(40);
const POOL = "0x71e1b52b4a1412b85740fd2f2086f70393e2d4de";
const BASE = "0x9B9b1171f0dafdedD474461399E44eb14E3e65aA";
const WETH = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ fake HTTP objects */
class FakeRes extends EventEmitter {
  statusCode = 200; headers: Record<string, string> = {}; writableEnded = false; body = "";
  setHeader(k: string, v: string | number) { this.headers[k.toLowerCase()] = String(v); }
  writeHead(code: number) { this.statusCode = code; return this; }
  end(body?: string) { this.writableEnded = true; this.body = body ?? ""; this.emit("finish"); this.emit("close"); return this; }
}
type Reply = { status: number; headers: Record<string, string>; json: Record<string, unknown> };
function request(path: string, init: { method?: string; headers?: Record<string, string>; body?: unknown; auth?: boolean } = {}) {
  const headers: Record<string, string> = { ...(init.auth === false ? {} : { authorization: `Bearer ${TOKEN}` }), ...init.headers };
  const raw = init.body === undefined ? [] : [Buffer.from(JSON.stringify(init.body))];
  if (init.body !== undefined) headers["content-type"] = headers["content-type"] ?? "application/json";
  const req = Object.assign(Readable.from(raw), { url: path, method: init.method ?? "GET", headers });
  return { req, res: new FakeRes() };
}
type Handler = (req: never, res: never) => Promise<void>;
function dispatch(handler: Handler, path: string, init?: Parameters<typeof request>[1]): { done: Promise<Reply>; res: FakeRes } {
  const { req, res } = request(path, init);
  const done = new Promise<Reply>((resolve) => {
    res.once("close", () => resolve({ status: res.statusCode, headers: res.headers, json: res.body ? JSON.parse(res.body) : {} }));
  });
  void handler(req as never, res as never);
  return { done, res };
}
const call = (handler: Handler, path: string, init?: Parameters<typeof request>[1]) => dispatch(handler, path, init).done;

/* ------------------------------------------------------------------ fake pool and query module */
/** A pool of ONE client, like db.ts (max: 1): connect() waits its turn. */
function fakePool() {
  const stats = { connects: 0, inUse: 0, maxInUse: 0, statements: [] as string[] };
  const waiting: Array<() => void> = [];
  const client = {
    query: async (text: string) => { stats.statements.push(text); return { rows: [] }; },
    release: () => { stats.inUse--; waiting.shift()?.(); },
  };
  return {
    stats,
    pool: {
      connect: async () => {
        stats.connects++;
        if (stats.inUse >= 1) await new Promise<void>((r) => waiting.push(r));
        stats.inUse++; stats.maxInUse = Math.max(stats.maxInUse, stats.inUse);
        return client;
      },
    },
  };
}
function fakeQuery(workMs = 0) {
  const calls: Array<{ fn: string; args: unknown[] }> = [];
  const gauge = { running: 0, maxRunning: 0 };
  const work = async (fn: string, args: unknown[], value: unknown) => {
    calls.push({ fn, args });
    gauge.running++; gauge.maxRunning = Math.max(gauge.maxRunning, gauge.running);
    try { if (workMs) await sleep(workMs); return value; } finally { gauge.running--; }
  };
  return {
    calls, gauge,
    module: {
      home: (_db: unknown, ...a: unknown[]) => work("home", a, { markets: [] }),
      search: (_db: unknown, ...a: unknown[]) => work("search", a, { assets: [], markets: [] }),
      status: (_db: unknown, ...a: unknown[]) => work("status", a, { ok: true }),
      list: (_db: unknown, ...a: unknown[]) => work("list", a, { markets: [], nextCursor: null, count: 0 }),
      asset: (_db: unknown, ...a: unknown[]) => work("asset", a, { asset: {} }),
      swaps: (_db: unknown, ...a: unknown[]) => work("swaps", a, { swaps: [], nextCursor: null }),
      candles: (_db: unknown, ...a: unknown[]) => work("candles", a, { candles: [] }),
      detail: (_db: unknown, ...a: unknown[]) => work("detail", a, { market: {} }),
      contract: (_db: unknown, ...a: unknown[]) => work("contract", a, { address: BASE }),
      marketEvidence: (_db: unknown, ...a: unknown[]) => work("marketEvidence", a, { id: `4663:uniswap-v2:${POOL}` }),
    },
  };
}
type Imports = { createDiscoveryHandler: (deps: Record<string, unknown>) => Handler; queries: typeof import("./discovery-api/queries") };
let mods: Imports;
before(async () => {
  const handler = await import("./discovery-api/handler");
  const queries = await import("./discovery-api/queries");
  mods = { createDiscoveryHandler: handler.createDiscoveryHandler as never, queries };
});
function makeHandler(opts: { workMs?: number; limits?: Record<string, number> } = {}) {
  const fq = fakeQuery(opts.workMs ?? 0);
  const fp = fakePool();
  const logs: string[] = [];
  const handler = mods.createDiscoveryHandler({ token: TOKEN, pool: fp.pool, query: fq.module, log: (l: string) => logs.push(l), logError: () => {}, ...(opts.limits ? { limits: opts.limits } : {}) });
  return { handler, fq, fp, logs };
}
const market = (suffix: string) => `/markets/4663/uniswap-v2/${POOL}/${suffix}`;

/* ------------------------------------------------------------------ P2: Ask / DYOR concurrency */
describe("P2 concurrency: the Analyze/Ask/DYOR request pattern", () => {
  it("the 3 parallel history reads (5m candles, 1h candles, swaps) all succeed", async () => {
    const { handler, fq, fp } = makeHandler({ workMs: 25 });
    const replies = await Promise.all([
      call(handler, market("candles?interval=5m&limit=61")),
      call(handler, market("candles?interval=1h&limit=121")),
      call(handler, market("swaps?limit=50")),
    ]);
    assert.deepEqual(replies.map((r) => r.status), [200, 200, 200]);
    assert.ok(fq.gauge.maxRunning <= 2, `at most 2 admitted at once, saw ${fq.gauge.maxRunning}`);
    assert.ok(fp.stats.maxInUse <= 1, "the single pooled connection is never shared");
  });

  it("one full Ask/DYOR run: list base+quote in parallel, then the 3 history reads in parallel", async () => {
    const { handler } = makeHandler({ workMs: 15 });
    const token = BASE.toLowerCase();
    const stage1 = await Promise.all([call(handler, `/markets?chainId=4663&base=${token}&limit=50`), call(handler, `/markets?chainId=4663&quote=${token}&limit=50`)]);
    const stage2 = await Promise.all([call(handler, market("candles?interval=5m&limit=61")), call(handler, market("candles?interval=1h&limit=121")), call(handler, market("swaps?limit=50"))]);
    assert.deepEqual([...stage1, ...stage2].map((r) => r.status), [200, 200, 200, 200, 200]);
  });

  it("two viewers at the same instant (6 requests) still fit the bounded queue", async () => {
    const { handler } = makeHandler({ workMs: 20 });
    const replies = await Promise.all(Array.from({ length: 6 }, (_, i) => call(handler, market(i % 3 === 2 ? "swaps?limit=50" : `candles?interval=${i % 3 ? "1h" : "5m"}&limit=61`))));
    assert.deepEqual(replies.map((r) => r.status), [200, 200, 200, 200, 200, 200]);
  });

  it("stays bounded: 20 simultaneous requests admit at most 2 at once, accept at most 6, and 429 the rest", async () => {
    const { handler, fq } = makeHandler({ workMs: 30 });
    const replies = await Promise.all(Array.from({ length: 20 }, () => call(handler, market("swaps?limit=50"))));
    const ok = replies.filter((r) => r.status === 200).length;
    const busy = replies.filter((r) => r.status === 429);
    assert.equal(ok + busy.length, 20);
    assert.equal(ok, 6, "2 running + 4 queued");
    assert.equal(busy.length, 14);
    assert.ok(busy.every((r) => r.headers["retry-after"] === "1" && r.json.error === "temporarily_busy"));
    assert.ok(fq.gauge.maxRunning <= 2, `max concurrently admitted ${fq.gauge.maxRunning}`);
  });

  it("a queued request waits a bounded time, then gets 429 instead of waiting forever", async () => {
    const { handler } = makeHandler({ workMs: 250, limits: { maxQueueWaitMs: 40 } });
    const replies = await Promise.all(Array.from({ length: 4 }, () => call(handler, market("swaps?limit=50"))));
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 200, 429, 429]);
  });

  it("a queued request whose client went away gives its place back", async () => {
    const { handler } = makeHandler({ workMs: 120, limits: { maxQueued: 1, maxQueueWaitMs: 1000 } });
    const active = [call(handler, market("swaps?limit=50")), call(handler, market("swaps?limit=50"))];
    await sleep(10);
    const abandoned = dispatch(handler, market("swaps?limit=50"));
    await sleep(10);
    abandoned.res.emit("close"); // client disconnected while queued
    await sleep(5);
    const next = await call(handler, market("swaps?limit=50"));
    assert.equal(next.status, 200, "the freed queue place is usable");
    assert.deepEqual((await Promise.all(active)).map((r) => r.status), [200, 200]);
  });

  it("keeps the 240 requests/minute limit", async () => {
    const { handler } = makeHandler();
    let last: Reply | undefined; let ok = 0;
    for (let i = 0; i < 241; i++) { last = await call(handler, "/status"); if (last.status === 200) ok++; }
    assert.equal(ok, 240);
    assert.equal(last!.status, 429);
  });

  it("keeps auth and the Origin rule ahead of the queue, even when saturated", async () => {
    const { handler } = makeHandler({ workMs: 60 });
    const load = Array.from({ length: 8 }, () => call(handler, market("swaps?limit=50")));
    assert.equal((await call(handler, market("swaps?limit=50"), { auth: false })).status, 401);
    assert.equal((await call(handler, market("swaps?limit=50"), { headers: { origin: "https://evil.example" } })).status, 403);
    assert.equal((await call(handler, "/status", { method: "DELETE" })).status, 405);
    await Promise.all(load);
  });
});

/* ------------------------------------------------------------------ P3: chain isolation */
describe("P3 chain isolation on /markets", () => {
  it("chainId=4663 and no chainId read Discovery 4663", async () => {
    const { handler, fq } = makeHandler();
    assert.equal((await call(handler, "/markets?chainId=4663&limit=5")).status, 200);
    assert.equal((await call(handler, "/markets?limit=5")).status, 200);
    assert.equal(fq.calls.filter((c) => c.fn === "list").length, 2);
  });
  for (const chain of ["46630", "1", "4664", "466", "1337"]) {
    it(`unsupported chainId=${chain} is refused and never touches the database`, async () => {
      const { handler, fq, fp } = makeHandler();
      const reply = await call(handler, `/markets?chainId=${chain}`);
      assert.equal(reply.status, 400);
      assert.equal(reply.json.error, "unsupported_chain_id");
      assert.deepEqual(reply.json.supportedChainIds, [4663]);
      assert.equal(fq.calls.length, 0);
      assert.equal(fp.stats.connects, 0);
    });
  }
  for (const chain of ["abc", "4663abc", "-4663", "4663.0", "04663", "", "0x1237", "4663%2C46630", "4663&chainId=46630", "46630&chainId=4663", "%20", "NaN", "1e3"]) {
    it(`malformed chainId=${JSON.stringify(chain)} is a 400`, async () => {
      const { handler, fq, fp } = makeHandler();
      const reply = await call(handler, `/markets?chainId=${chain}`);
      assert.equal(reply.status, 400);
      assert.equal(reply.json.error, "invalid_chain_id");
      assert.equal(fq.calls.length, 0);
      assert.equal(fp.stats.connects, 0);
    });
  }
  it("path routes stay chain-exact: /markets/46630/... is a plain 404", async () => {
    const { handler, fq } = makeHandler();
    for (const suffix of ["", "/swaps", "/candles"]) {
      const reply = await call(handler, `/markets/46630/uniswap-v2/${POOL}${suffix}`);
      assert.equal(reply.status, 404);
    }
    assert.equal(fq.calls.length, 0);
  });
  it("queries.list refuses a non-4663 chain itself (defence in depth) and issues no SQL", async () => {
    const db = fakeDb(() => []);
    await assert.rejects(() => mods.queries.list(db as never, new URLSearchParams("chainId=46630")));
    assert.equal(db.statements.length, 0);
  });
  it("queries.list for 4663 filters the chain in SQL and scopes base/quote to 4663 ids", async () => {
    const db = fakeDb(() => []);
    const page = await mods.queries.list(db as never, new URLSearchParams(`chainId=4663&base=${BASE.toLowerCase()}&limit=7`));
    assert.deepEqual(page, { markets: [], nextCursor: null, count: 0 });
    assert.equal(db.statements.length, 1);
    assert.match(db.statements[0].text, /"chainId"=4663/);
    assert.ok(!/46630/.test(db.statements[0].text));
    assert.ok(db.statements[0].values.includes(`4663:${BASE.toLowerCase()}`));
    assert.equal(db.statements[0].values.at(-1), 8, "limit+1 look-ahead row");
  });
});

/* ------------------------------------------------------------------ P4: parameter contracts */
describe("P4 query-parameter contracts", () => {
  it("swaps: minUsd reaches the query as a number; bad minUsd is a 400", async () => {
    const { handler, fq } = makeHandler();
    assert.equal((await call(handler, market("swaps?limit=25&minUsd=2500"))).status, 200);
    const swapCall = fq.calls.find((c) => c.fn === "swaps")!;
    assert.equal(swapCall.args[3], 2500);
    for (const bad of ["abc", "-5", "0", "1e400", "10000001", "5;6"]) {
      const reply = await call(handler, market(`swaps?minUsd=${bad}`));
      assert.equal(reply.status, 400, `minUsd=${bad}`);
      assert.equal(reply.json.error, "invalid_min_usd");
    }
    assert.equal(fq.calls.filter((c) => c.fn === "swaps").length, 1);
  });
  it("candles: only 1m/5m/1h/1d are accepted, no interval means 5m, anything else is a 400 (no silent 5m)", async () => {
    const { handler, fq } = makeHandler();
    for (const ok of ["1m", "5m", "1h", "1d"]) assert.equal((await call(handler, market(`candles?interval=${ok}`))).status, 200);
    assert.equal((await call(handler, market("candles"))).status, 200);
    assert.deepEqual(fq.calls.map((c) => c.args[1]), ["1m", "5m", "1h", "1d", "5m"]);
    const before = fq.calls.length;
    for (const bad of ["6h", "xyz", "", "5M", "5m,1h", "15m", "0"]) {
      const reply = await call(handler, market(`candles?interval=${encodeURIComponent(bad)}`));
      assert.equal(reply.status, 400, `interval=${bad}`);
      assert.equal(reply.json.error, "invalid_interval");
    }
    assert.equal(fq.calls.length, before, "a rejected interval never reaches the query");
  });
  it("queries.candles rejects an unknown interval itself and issues no SQL", async () => {
    const db = fakeDb(() => []);
    await assert.rejects(() => mods.queries.candles(db as never, `4663:uniswap-v2:${POOL}`, "6h", 10));
    assert.equal(db.statements.length, 0);
  });
  it("queries.candles returns null for a missing market instead of an empty history", async () => {
    const db = fakeDb(() => []);
    const result = await mods.queries.candles(db as never, `4663:uniswap-v2:${POOL}`, "5m", 10);
    assert.equal(result, null);
    assert.equal(db.statements.some((statement) => /FROM "DiscoveredCandle"/.test(statement.text)), false);
  });
  it("queries.candles labels an existing empty market as partial-indexed history", async () => {
    const db = fakeDb((text) => /SELECT id FROM "DiscoveredMarket" WHERE id=\$1/.test(text) ? [{ id: `4663:uniswap-v2:${POOL}` }] : []);
    const result = await mods.queries.candles(db as never, `4663:uniswap-v2:${POOL}`, "5m", 10) as { history?: string; candles?: unknown[]; interval?: string };
    assert.equal(result.interval, "5m");
    assert.equal(result.history, "partial-indexed");
    assert.deepEqual(result.candles, []);
  });
  it("queries.candles uses a 1-minute tail window for interval=1m, not a 5-minute window", async () => {
    const db = fakeDb((text) => /SELECT id FROM "DiscoveredMarket" WHERE id=\$1/.test(text) ? [{ id: `4663:uniswap-v2:${POOL}` }] : []);
    const before = Date.now();
    await mods.queries.candles(db as never, `4663:uniswap-v2:${POOL}`, "1m", 10);
    const swapSelect = db.statements.find((statement) => /FROM "DiscoveredSwap"/.test(statement.text) && /timestamp>=/.test(statement.text));
    assert.ok(swapSelect, "1m candles still read the retained swap tail");
    const since = swapSelect.values[1] as Date;
    const lookbackMs = before - since.getTime();
    assert.ok(lookbackMs >= 10 * 60_000 && lookbackMs <= 12 * 60_000, `1m lookback should be 11 minutes, got ${lookbackMs}ms`);
  });
  it("limit: malformed or non-positive is a 400, an oversized value is clamped (existing behaviour kept)", async () => {
    const { handler, fq } = makeHandler();
    for (const path of ["swaps", "candles", "/markets"]) {
      for (const bad of ["abc", "0", "-1", "1.5", "1e3", "", "NaN", "7;8"]) {
        const url = path === "/markets" ? `/markets?limit=${bad}` : market(`${path}?limit=${bad}`);
        const reply = await call(handler, url);
        assert.equal(reply.status, 400, `${path} limit=${bad}`);
        assert.equal(reply.json.error, "invalid_limit");
      }
    }
    assert.equal(fq.calls.length, 0);
    assert.equal((await call(handler, market("swaps?limit=500"))).status, 200);
    assert.equal(fq.calls.at(-1)!.args[2], 50, "swaps limit above the endpoint maximum is clamped to 50");
    assert.equal((await call(handler, market("candles?limit=99999"))).status, 200);
    assert.equal(fq.calls.at(-1)!.args[2], 1000, "candles limit above the endpoint maximum is clamped to 1000");
  });
  it("cursor, venue, base and quote: malformed values are 400s", async () => {
    const { handler, fq } = makeHandler();
    const cases: Array<[string, string]> = [
      [market("swaps?cursor=" + encodeURIComponent("x'; DROP TABLE y;--")), "invalid_cursor"],
      [market("swaps?cursor=" + "a".repeat(300)), "invalid_cursor"],
      ["/markets?cursor=" + encodeURIComponent("a b"), "invalid_cursor"],
      ["/markets?venue=" + encodeURIComponent("uniswap v2;"), "invalid_venue"],
      ["/markets?base=0x123", "invalid_address"],
      ["/markets?quote=notanaddress", "invalid_address"],
    ];
    for (const [url, code] of cases) { const reply = await call(handler, url); assert.equal(reply.status, 400, url); assert.equal(reply.json.error, code, url); }
    assert.equal(fq.calls.length, 0);
    assert.equal((await call(handler, "/markets?venue=all")).status, 200, "venue=all means no venue filter");
    assert.equal((await call(handler, "/markets?venue=uniswap-v4&base=" + BASE)).status, 200);
  });
  it("/home: invalid GET parameters and an invalid POST body are 400 invalid_request, not 'discovery_read_unavailable'", async () => {
    const { handler } = makeHandler();
    const getBad = await call(handler, "/home?limit=abc");
    assert.equal(getBad.status, 400); assert.equal(getBad.json.error, "invalid_request");
    const postBad = await call(handler, "/home", { method: "POST", body: { limit: 5000, bogus: true } });
    assert.equal(postBad.status, 400); assert.equal(postBad.json.error, "invalid_request");
    const postJson = await call(handler, "/home", { method: "POST", headers: { "content-type": "application/json" }, body: undefined });
    assert.ok([400, 200].includes(postJson.status));
    assert.equal((await call(handler, "/home?board=trending&limit=10")).status, 200);
  });
  it("an unknown route is a 404 that does not use a database connection", async () => {
    const { handler, fp } = makeHandler();
    assert.equal((await call(handler, "/nope")).status, 404);
    assert.equal(fp.stats.connects, 0);
  });
  it("handler maps a missing market or asset null to 404, not an empty history", async () => {
    const fq = fakeQuery();
    fq.module.swaps = async (_db: unknown, ...a: unknown[]) => { fq.calls.push({ fn: "swaps", args: a }); return null; };
    fq.module.candles = async (_db: unknown, ...a: unknown[]) => { fq.calls.push({ fn: "candles", args: a }); return null; };
    fq.module.detail = async (_db: unknown, ...a: unknown[]) => { fq.calls.push({ fn: "detail", args: a }); return null; };
    fq.module.asset = async (_db: unknown, ...a: unknown[]) => { fq.calls.push({ fn: "asset", args: a }); return null; };
    const fp = fakePool();
    const handler = mods.createDiscoveryHandler({ token: TOKEN, pool: fp.pool, query: fq.module, log: () => {}, logError: () => {} });
    for (const path of [market("swaps"), market("candles?interval=5m"), `/markets/4663/uniswap-v2/${POOL}`, `/assets/${BASE}`]) {
      const reply = await call(handler, path);
      assert.equal(reply.status, 404, path);
      assert.equal(reply.json.error, "not_found", path);
    }
  });
  it("handler keeps an existing market with no swaps or candles as 200 empty", async () => {
    const { handler } = makeHandler();
    const swaps = await call(handler, market("swaps"));
    const candles = await call(handler, market("candles?interval=5m"));
    assert.equal(swaps.status, 200);
    assert.deepEqual(swaps.json, { swaps: [], nextCursor: null });
    assert.equal(candles.status, 200);
    assert.deepEqual(candles.json, { candles: [] });
  });
  it("candle-versus-swaps SKIP is documented as not a match", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("./validate-discovery-candles-vs-swaps.ts", import.meta.url), "utf8");
    assert.match(source, /SKIP is not a candle-versus-swaps match/);
    assert.match(source, /RESULT SKIP/);
    assert.doesNotMatch(source, /SKIP no DiscoveredSwap rows[\s\S]{0,80}RESULT PASS/);
  });
  it("live server.ts uses the contract handler and never coerces an unknown candle interval to 5m", async () => {
    const { readFileSync } = await import("node:fs");
    const server = readFileSync(new URL("./discovery-api/server.ts", import.meta.url), "utf8");
    assert.match(server, /createDiscoveryHandler/);
    assert.match(server, /discovery_read_unavailable/);
    assert.doesNotMatch(server, /\['1m','5m','1h','1d'\]\.includes\(sp\.get\('interval'\)/);
    assert.doesNotMatch(server, /: '5m'/);
  });
  it("handler rejects duplicate search q values instead of taking the first", async () => {
    const { handler, fq, fp } = makeHandler();
    const reply = await call(handler, "/search?q=WETH&q=USDG");
    assert.equal(reply.status, 400);
    assert.equal(reply.json.error, "invalid_request");
    assert.equal(fq.calls.length, 0);
    assert.equal(fp.stats.connects, 0);
  });
  it("handler rejects an unknown candle interval with 400 and never queries 5m instead", async () => {
    const { handler, fq, fp } = makeHandler();
    const reply = await call(handler, market("candles?interval=6h"));
    assert.equal(reply.status, 400);
    assert.equal(reply.json.error, "invalid_interval");
    assert.equal(fq.calls.length, 0);
    assert.equal(fp.stats.connects, 0);
  });
  it("handler keeps contract and market-evidence reads on the live route table", async () => {
    const { handler, fq } = makeHandler();
    const contract = await call(handler, `/contracts/${BASE}`);
    assert.equal(contract.status, 200);
    assert.equal(fq.calls.at(-1)?.fn, "contract");
    const evidence = await call(handler, `/markets/4663/uniswap-v2/${POOL}/evidence`);
    assert.equal(evidence.status, 200);
    assert.equal(fq.calls.at(-1)?.fn, "marketEvidence");
  });
});

/* ------------------------------------------------------------------ queries.ts with a fake node-postgres handle */
type Stmt = { text: string; values: unknown[] };
function fakeDb(answer: (text: string, values: unknown[]) => unknown[] | undefined) {
  const statements: Stmt[] = [];
  return { statements, query: async (text: string, values: unknown[] = []) => { statements.push({ text, values }); return { rows: answer(text, values) ?? [] }; } };
}
const assetRow = (address: string, symbol: string, decimals: number) => ({ id: `4663:${address.toLowerCase()}`, chainId: 4663, address, normalizedAddress: address.toLowerCase(), name: symbol, symbol, decimals, totalSupply: null, firstSeenBlock: 1n, firstSeenAt: new Date("2026-11-20T00:00:00Z"), source: "fixture", metadataStatus: "OK", metadataError: null });
const marketRow = (over: Record<string, unknown> = {}) => ({
  id: `4663:uniswap-v2:${POOL}`, chainId: 4663, marketKey: `4663:uniswap-v2:${POOL}`, venueRowId: "venue-v2", venueId: "uniswap-v2", poolId: POOL, poolAddress: POOL,
  baseAssetId: `4663:${BASE.toLowerCase()}`, quoteAssetId: `4663:${WETH.toLowerCase()}`, currency0: BASE, currency1: WETH, feeTier: 30, hooks: null, tickSpacing: null,
  createdBlock: 121_000_000n, createdAt: new Date("2026-11-24T04:42:40Z"), discoveredAt: new Date("2026-11-24T04:43:00Z"), status: "ACTIVE", classification: "STANDARD",
  sqrtPriceX96: null, tick: null, liquidity: null, priceQuote: "0.000000000000000426", priceUsd: "0.000000000000742", liquidityUsd: null,
  tradeCount: 131, buyCount: 70, sellCount: 61, lastSwapAt: new Date("2026-11-24T05:29:40Z"), lastSwapBlock: 121_990_933n, createdTxHash: null, createdLogIndex: null, ...over,
});
const swapRow = (id: string, minutesAfter: number, priceQuote: string, priceUsd: string | null, baseHuman: number, quoteHuman: number) => ({
  id, marketId: `4663:uniswap-v2:${POOL}`, txHash: "0x" + "ab".repeat(32), logIndex: 1, blockNumber: 121_000_000n + BigInt(minutesAfter),
  timestamp: new Date(Date.parse("2026-11-24T05:00:00Z") + minutesAfter * 60_000), trader: null, sender: null, amount0: "0", amount1: "0",
  baseAmount: BigInt(Math.round(baseHuman * 1e18)).toString(), quoteAmount: BigInt(Math.round(quoteHuman * 1e18)).toString(), priceQuote, priceUsd, side: "BUY", sqrtPriceX96: null, liquidity: null,
});
const venueRow = { id: "venue-v2", venueId: "uniswap-v2", name: "Uniswap V2", protocol: "UNISWAP_V2", chainId: 4663, factory: "0xfactory" };
/** Answers every statement hydrate() issues for one market; `overrides` lets a test supply cursor / swap rows. */
function hydrateDb(opts: { market?: Record<string, unknown>; cursor?: Array<{ id: string; through: Date }>; swaps?: Array<Record<string, unknown>> } = {}) {
  const m = opts.market ?? marketRow();
  return fakeDb((text) => {
    if (/WITH recent AS/.test(text)) return [{ id: m.id, complete: false, quote: null, usd: null, trades: null, buys: null, sells: null }];
    if (/FROM "DiscoveredAsset" WHERE id = ANY/.test(text)) return [assetRow(BASE, "SNP6900", 18), assetRow(WETH, "WETH", 18)];
    if (/FROM "MarketVenue"/.test(text)) return [venueRow];
    if (/make_interval/.test(text)) return [];
    if (/FROM "LiquiditySnapshot"/.test(text)) return [{ id: m.id, reserveBase: null, reserveQuote: null }];
    if (/FROM "DiscoveryMetricCursor"/.test(text) && /ANY/.test(text)) return opts.cursor ?? [];
    if (/FROM "DiscoveredSwap"/.test(text) && /LATERAL/.test(text)) return opts.swaps ?? [];
    if (/WHERE id=\$1/.test(text) && /"DiscoveredAsset"/.test(text)) return [assetRow(BASE, "SNP6900", 18)];
    if (/count\(\*\)/.test(text)) return [{ count: 1 }];
    if (/FROM "DiscoveredMarket" WHERE "chainId"=4663/.test(text)) return [m];
    return [];
  });
}

describe("P1 metricsAsOf is an indexed watermark, never the request time", () => {
  const SNAPSHOT_THROUGH = new Date("2026-11-24T07:12:47.000Z"); // the ~6-day-old restored snapshot
  it("a market on a 24 Nov snapshot reports the 24 Nov certified watermark, not 'now'", async () => {
    const db = hydrateDb({ cursor: [{ id: "4663:uniswap-v2", through: SNAPSHOT_THROUGH }] });
    const result = await mods.queries.asset(db as never, BASE);
    const row = (result as { markets: Array<Record<string, unknown>> }).markets[0];
    assert.equal(row.metricsAsOf, "2026-11-24T07:12:47.000Z");
    assert.equal(row.lastSwapAt, "2026-11-24T05:29:40.000Z");
    assert.equal(row.metricsCoverage, "incomplete");
    assert.ok(Date.now() - Date.parse(row.metricsAsOf as string) > 5 * 86_400_000, "the value is days old, so it cannot be the request time");
  });
  it("no certified cursor for the venue means null (unavailable), never an invented timestamp", async () => {
    const db = hydrateDb({ cursor: [] });
    const row = ((await mods.queries.asset(db as never, BASE)) as { markets: Array<Record<string, unknown>> }).markets[0];
    assert.equal(row.metricsAsOf, null);
  });
  it("a cursor ahead of the current 5-minute boundary is capped at that boundary and never exceeds the request time", async () => {
    const db = hydrateDb({ cursor: [{ id: "4663:uniswap-v2", through: new Date(Date.now() + 3_600_000) }] });
    const before = Date.now();
    const row = ((await mods.queries.asset(db as never, BASE)) as { markets: Array<Record<string, unknown>> }).markets[0];
    const asOf = Date.parse(row.metricsAsOf as string);
    assert.ok(asOf <= before + 1000 && asOf > before - 600_000, "within one closed window of now");
    assert.equal(asOf % 300_000, 0, "a closed five-minute boundary");
  });
  it("a cursor for a different venue is not used", async () => {
    const db = hydrateDb({ cursor: [{ id: "4663:uniswap-v4", through: SNAPSHOT_THROUGH }] });
    const row = ((await mods.queries.asset(db as never, BASE)) as { markets: Array<Record<string, unknown>> }).markets[0];
    assert.equal(row.metricsAsOf, null);
  });
});

describe("P4 swaps minUsd", () => {
  const rows = [
    swapRow("s1", 5, "0.0005", "1.00", 100, 0.05),   // $100
    swapRow("s2", 4, "0.0005", "1.00", 3_000, 1.5),   // $3,000
    swapRow("s3", 3, "0.0005", "1.00", 10, 0.005),    // $10
    swapRow("s4", 2, "0.0005", "1.00", 9_000, 4.5),   // $9,000
  ];
  const swapsDb = () => fakeDb((text) => {
    if (/SELECT id FROM "DiscoveredMarket" WHERE id=\$1/.test(text)) return [{ id: `4663:uniswap-v2:${POOL}` }];
    if (/FROM "DiscoveredSwap"/.test(text)) return rows;
    if (/"DiscoveredMarket" m JOIN "DiscoveredAsset"/.test(text) || /"baseAssetId"/.test(text) && /decimals/.test(text)) return [{ decimals: 18, base: 18, quote: 18 }];
    return [];
  });
  it("minUsd filters by USD notional (base amount x priceUsd) and says so", async () => {
    const db = swapsDb();
    const result = await mods.queries.swaps(db as never, `4663:uniswap-v2:${POOL}`, null, 25, 2500) as { swaps: Array<{ id: string }>; minUsd?: number; largeTradeUnavailableReason?: string | null };
    assert.deepEqual(result.swaps.map((s) => s.id), ["s2", "s4"]);
    assert.equal(result.minUsd, 2500);
    assert.equal(result.largeTradeUnavailableReason, null);
    const swapSelect = db.statements.find((statement) => /FROM "DiscoveredSwap"/.test(statement.text));
    assert.ok(swapSelect, "minUsd still reads retained swaps after the market existence check");
    assert.equal(swapSelect.values.at(-1), 101, "scans a bounded wider window (4 x limit, max 200) plus the look-ahead row");
  });
  it("without minUsd the page is unfiltered and the response shape is unchanged", async () => {
    const result = await mods.queries.swaps(swapsDb() as never, `4663:uniswap-v2:${POOL}`, null, 25) as Record<string, unknown>;
    assert.deepEqual(Object.keys(result).sort(), ["nextCursor", "swaps"]);
    assert.equal((result.swaps as unknown[]).length, 4);
  });
  it("swaps without a USD price are reported as unavailable, never treated as $0", async () => {
    const noUsd = rows.map((r) => ({ ...r, priceUsd: null }));
    const db = fakeDb((text) => /SELECT id FROM "DiscoveredMarket" WHERE id=\$1/.test(text) ? [{ id: `4663:uniswap-v2:${POOL}` }] : /FROM "DiscoveredSwap"/.test(text) ? noUsd : /decimals/.test(text) ? [{ decimals: 18 }] : []);
    const result = await mods.queries.swaps(db as never, `4663:uniswap-v2:${POOL}`, null, 25, 100) as { swaps: unknown[]; largeTradeUnavailableReason?: string | null };
    assert.equal(result.swaps.length, 0);
    assert.match(String(result.largeTradeUnavailableReason), /unavailable/i);
  });
  it("a missing market is null, not an empty swap page", async () => {
    const db = fakeDb(() => []);
    const result = await mods.queries.swaps(db as never, `4663:uniswap-v2:${POOL}`, null, 25);
    assert.equal(result, null);
    assert.equal(db.statements.some((statement) => /FROM "DiscoveredSwap"/.test(statement.text)), false);
  });
  it("limit is still clamped to 50 inside queries.swaps", async () => {
    const db = swapsDb();
    await mods.queries.swaps(db as never, `4663:uniswap-v2:${POOL}`, null, 500);
    const swapSelect = db.statements.find((statement) => /FROM "DiscoveredSwap"/.test(statement.text));
    assert.ok(swapSelect);
    assert.equal(swapSelect.values.at(-1), 51);
  });
});

describe("P4 V4 coverage in /status", () => {
  const checkpoint = (venueId: string, startBlock: number, lastBlock: number) => ({ venueId, startBlock: String(startBlock), lastBlock: String(lastBlock), safeBlock: String(lastBlock), updatedAt: new Date("2026-11-24T08:00:00Z") });
  it("no checkpoints (restored snapshot): targetEnd and v4CoveragePercent are null, never 0", async () => {
    const status = await mods.queries.status(fakeDb(() => []) as never) as { history: Record<string, unknown> };
    assert.equal(status.history.targetEnd, null);
    assert.equal(status.history.v4CoveragePercent, null);
    assert.equal(status.history.v4CoverageStatus, "unavailable");
    assert.equal(status.history.v4Complete, false, "not proven complete");
  });
  it("a target but no V4 shard rows is unavailable, not 0%", async () => {
    const status = await mods.queries.status(fakeDb(() => [checkpoint("catalog-target", 0, 10_000)]) as never) as { history: Record<string, unknown> };
    assert.equal(status.history.targetEnd, "10000");
    assert.equal(status.history.v4CoveragePercent, null);
    assert.equal(status.history.v4CoverageStatus, "unavailable");
  });
  it("partial and complete V4 history report real numbers", async () => {
    const partial = await mods.queries.status(fakeDb(() => [checkpoint("catalog-target", 0, 10_000), checkpoint("uniswap-v4-history-s0", 9_070, 9_535)]) as never) as { history: Record<string, unknown> };
    assert.equal(partial.history.v4CoverageStatus, "partial");
    assert.ok((partial.history.v4CoveragePercent as number) > 49 && (partial.history.v4CoveragePercent as number) < 51);
    assert.equal(partial.history.v4Complete, false);
    const complete = await mods.queries.status(fakeDb(() => [checkpoint("catalog-target", 0, 10_000), checkpoint("uniswap-v4-history-s0", 9_070, 10_000)]) as never) as { history: Record<string, unknown> };
    assert.equal(complete.history.v4CoverageStatus, "complete");
    assert.equal(complete.history.v4CoveragePercent, 100);
    assert.equal(complete.history.v4Complete, true);
  });
  it("count fields stay explicitly unavailable", async () => {
    const status = await mods.queries.status(fakeDb(() => []) as never) as Record<string, unknown>;
    assert.equal(status.countsUnavailable, true);
    assert.equal(status.markets, null);
  });
});

describe("P4 price provenance (SNP6900 dust-swap price)", () => {
  // Real fixture shape from the 24 Nov snapshot: a ~1e-7 WETH trade set priceQuote 4.26e-16 (priceUsd 7.4e-13)
  // while the trade before it was around 8e-9 WETH per token.
  const dustLast = { id: `4663:uniswap-v2:${POOL}`, swapId: "dust", timestamp: new Date("2026-11-24T05:29:40Z"), baseAmount: "234741784037558685000000000", quoteAmount: "100000000000", priceQuote: "0.000000000000000426", priceUsd: "0.000000000000742", prevPriceQuote: "0.000000008" };
  const healthyLast = { id: `4663:uniswap-v2:${POOL}`, swapId: "ok", timestamp: new Date("2026-11-24T05:29:40Z"), baseAmount: "500000000000000000000", quoteAmount: "1000000000000000000", priceQuote: "0.002", priceUsd: "3.50", prevPriceQuote: "0.0021" };
  const view = async (swaps: unknown[], market = marketRow()) => ((await mods.queries.asset(hydrateDb({ market, swaps: swaps as never }) as never, BASE)) as { markets: Array<Record<string, any>> }).markets[0];
  it("keeps the raw observation unchanged and marks it unreliable with reasons", async () => {
    const row = await view([dustLast]);
    assert.equal(row.priceQuote, "0.000000000000000426", "raw price preserved");
    assert.equal(row.priceUsd, "0.000000000000742", "raw USD price preserved");
    assert.equal(row.liquidityUsd, null, "no invented liquidity");
    assert.equal(row.priceProvenance.reliability, "unreliable");
    assert.equal(row.priceProvenance.basis, "last_indexed_swap");
    assert.equal(row.priceProvenance.observedAt, "2026-11-24T05:29:40.000Z");
    for (const reason of ["dust_last_swap", "diverges_from_prior_swap", "no_liquidity_data"]) assert.ok(row.priceProvenance.reasons.includes(reason), reason);
    assert.ok(Number(row.priceProvenance.lastSwapNotionalUsd) < 1);
  });
  it("an ordinary last swap is never called reliable, but is not marked unreliable either", async () => {
    const row = await view([healthyLast]);
    assert.equal(row.priceUsd, "0.000000000000742", "market row untouched");
    assert.equal(row.priceProvenance.reliability, "unverified");
    assert.ok(!row.priceProvenance.reasons.includes("dust_last_swap"));
  });
  it("no USD price means unavailable, not a made-up value", async () => {
    const row = await view([], marketRow({ priceUsd: null, priceQuote: null }));
    assert.equal(row.priceUsd, null);
    assert.equal(row.priceProvenance.reliability, "unavailable");
    assert.ok(row.priceProvenance.reasons.includes("no_usd_price"));
  });
  it("the existing market fields keep their names and values (additive change only)", async () => {
    const row = await view([healthyLast]);
    for (const key of ["marketKey", "chainId", "venueId", "poolId", "poolAddress", "base", "quote", "priceQuote", "priceUsd", "liquidityUsd", "volume24hUsd", "volume24hQuote", "tradeCount", "trades24h", "buys24h", "sells24h", "metricsCoverage", "metricsAsOf", "lastSwapAt", "createdAt"]) assert.ok(key in row, key);
    assert.equal(row.chainId, 4663);
    assert.equal(row.marketKey, `4663:uniswap-v2:${POOL}`);
    assert.equal(row.venueId, "uniswap-v2");
    assert.equal(row.poolId, POOL);
  });
});

/* ------------------------------------------------------------------ C1: /home gainers / losers are not reported as ranked */
/**
 * The catalog SQL has no gain/loss ordering, so board=gainers|losers runs the recency-ordered All SQL. The response must
 * say 'all' (what the deployed 304b5c8 API said), keep that list untouched, and state the unavailable ranking in the
 * existing optional `rankingError` field (lib/home/markets.ts HomeMarketsResult). No percentage is computed.
 */
function homeDb() {
  const inner = hydrateDb();
  const statements: Stmt[] = [];
  const m = marketRow();
  return {
    statements,
    query: async (text: string, values: unknown[] = []) => {
      statements.push({ text, values });
      if (/"pairFiCount"/.test(text)) return { rows: [{ entries: [{ id: m.id, source: "discovery" }], pairFiCount: 0 }] };
      if (/"representativeId"/.test(text)) return { rows: [{ ...m, representativeId: m.id, poolCount: 1 }] };
      if (/^SELECT m\.id FROM "DiscoveredMarket" m/.test(text.trim())) return { rows: [{ id: m.id }] };
      return inner.query(text, values);
    },
    release: () => {},
  };
}
const catalogSql = (db: { statements: Stmt[] }) => db.statements.find((s) => /"pairFiCount"/.test(s.text))!.text;
const homeOf = async (board: string | undefined, extra: Record<string, unknown> = {}) => {
  const db = homeDb();
  const result = (await mods.queries.home(db as never, { board, limit: 5, ...extra } as never)) as unknown as Record<string, unknown> & { markets: Array<Record<string, unknown>> };
  return { db, result };
};
const CLIENT_KEYS = ["markets", "count", "nextOffset", "pairFiCount", "discoveryCount", "discoveryError", "nativeError", "rankingError", "board", "venue"];

describe("C1 /home gainers and losers are not reported as ranked boards", () => {
  for (const requested of ["gainers", "losers"] as const) {
    it(`board=${requested} is reported as 'all' with the ranking marked unavailable`, async () => {
      const { result } = await homeOf(requested);
      assert.equal(result.board, "all", "must not echo a ranking the SQL did not perform");
      assert.equal(typeof result.rankingError, "string");
      assert.match(result.rankingError as string, new RegExp(requested === "gainers" ? "Gainers" : "Losers"));
      assert.match(result.rankingError as string, /recency-ordered All board/);
      assert.equal(result.nativeError, null);
      assert.equal(result.discoveryError, null);
      assert.equal(result.markets.length, 1);
    });
    it(`board=${requested} returns exactly the All list: same SQL text, same markets, same paging; no invented change`, async () => {
      const g = await homeOf(requested), a = await homeOf("all");
      assert.equal(catalogSql(g.db), catalogSql(a.db), "same ordering SQL as All");
      assert.deepEqual(g.db.statements.map((s) => s.text), a.db.statements.map((s) => s.text), "same statements, same order");
      const { board: _b, rankingError: _r, ...gRest } = g.result;
      const { board: _b2, ...aRest } = a.result;
      assert.deepEqual(gRest, aRest);
      for (const row of g.result.markets) assert.equal(row.change24hPct ?? null, null, "no percent change is invented for an unranked board");
    });
  }
  it("board=all keeps its behaviour: board 'all', no rankingError key", async () => {
    const { result } = await homeOf("all");
    assert.equal(result.board, "all");
    assert.equal("rankingError" in result, false);
    assert.equal(result.venue, "all");
  });
  it("an absent or unknown board still means All, as before (no ranking claim, no rankingError)", async () => {
    for (const board of [undefined, "bogus", "GAINERS", ""]) {
      const { result } = await homeOf(board);
      assert.equal(result.board, "all", String(board));
      assert.equal("rankingError" in result, false, String(board));
    }
  });
  it("the other supported boards are unchanged: echoed as requested, own ordering, no rankingError", async () => {
    const allSql = catalogSql((await homeOf("all")).db);
    const expectOrder: Record<string, RegExp | null> = { volume: /volume DESC NULLS LAST/, liquidity: /liquidity DESC NULLS LAST/, trending: /complete DESC/, new: /created DESC/, pairfi: /created DESC/ };
    for (const [board, order] of Object.entries(expectOrder)) {
      const { db, result } = await homeOf(board, board === "pairfi" ? { venue: "pairfi" } : {});
      assert.equal(result.board, board);
      assert.equal("rankingError" in result, false, board);
      assert.ok(order!.test(catalogSql(db)) || board === "pairfi", `${board} keeps its ordering`);
      if (board === "volume" || board === "liquidity" || board === "trending") assert.notEqual(catalogSql(db), allSql, `${board} still differs from All`);
    }
  });
  it("a venue filter is preserved when a ranked board is downgraded", async () => {
    const g = await homeOf("gainers", { venue: "uniswap-v2" }), a = await homeOf("all", { venue: "uniswap-v2" });
    assert.equal(g.result.venue, "uniswap-v2");
    assert.equal(catalogSql(g.db), catalogSql(a.db));
    assert.ok(g.result.rankingError);
  });
  it("e780b0c client contract: only HomeMarketsResult keys, the page checks of listRemoteHomeMarkets pass, board is a HomeBoard", async () => {
    const { HOME_BOARDS } = await import("../lib/home/ranking");
    for (const requested of ["gainers", "losers", "all", "volume"]) {
      const { result } = await homeOf(requested);
      for (const key of Object.keys(result)) assert.ok(CLIENT_KEYS.includes(key), `unexpected response key ${key}`);
      assert.ok((HOME_BOARDS as readonly string[]).includes(result.board as string));
      // The predicate lib/home/remote-markets.ts applies to every API page (rows are discovery rows, no native rows requested).
      const limit = 5;
      const rejected = !Array.isArray(result.markets) || result.nativeError || result.discoveryError || result.markets.length > limit ||
        result.markets.some((row) => !row || !["pairfi", "discovery"].includes(row.source as string)) ||
        new Set(result.markets.map((row) => (row.id as string)?.toLowerCase())).size !== result.markets.length ||
        (result.nextOffset !== null && result.nextOffset !== 0 + result.markets.length);
      assert.equal(Boolean(rejected), false, requested);
      assert.ok(result.rankingError === undefined || typeof result.rankingError === "string");
    }
  });
  it("e780b0c types: rankingError is an existing optional HomeMarketsResult field and the terminal surfaces it as a warning", async () => {
    const { readFileSync } = await import("node:fs");
    const root = join(import.meta.dirname ?? ".", "..");
    assert.match(readFileSync(join(root, "lib/home/markets.ts"), "utf8"), /rankingError\?: string \| null;/);
    assert.match(readFileSync(join(root, "app/api/terminal/markets/route.ts"), "utf8"), /listed\.rankingError/);
  });
  it("through the HTTP handler with the real queries: gainers answers 200, board 'all', rankingError set; invalid input keeps its errors", async () => {
    const db = homeDb();
    const pool = { connect: async () => db };
    const handler = mods.createDiscoveryHandler({ token: TOKEN, pool, query: mods.queries, log: () => {}, logError: () => {} });
    const ok = await call(handler, "/home?board=gainers&limit=5");
    assert.equal(ok.status, 200);
    assert.equal(ok.json.board, "all");
    assert.match(ok.json.rankingError as string, /Gainers/);
    const post = await call(handler, "/home", { method: "POST", body: { board: "losers", venue: "all", offset: 0, limit: 5, nativeRows: [] } });
    assert.equal(post.status, 200);
    assert.equal(post.json.board, "all");
    assert.match(post.json.rankingError as string, /Losers/);
    const vol = await call(handler, "/home?board=volume&limit=5");
    assert.equal(vol.json.board, "volume");
    assert.equal("rankingError" in vol.json, false);
    const bad = await call(handler, "/home?board=gainers&limit=abc");
    assert.equal(bad.status, 400); assert.equal(bad.json.error, "invalid_request");
    const longBoard = await call(handler, `/home?board=${"g".repeat(21)}`);
    assert.equal(longBoard.status, 400); assert.equal(longBoard.json.error, "invalid_request");
    const badPost = await call(handler, "/home", { method: "POST", body: { board: "gainers", limit: 5000, bogus: true } });
    assert.equal(badPost.status, 400); assert.equal(badPost.json.error, "invalid_request");
    assert.equal((await call(handler, "/home?board=gainers", { auth: false })).status, 401);
    assert.equal((await call(handler, "/home?board=gainers", { headers: { origin: "https://x.example" } })).status, 403);
  });
});
