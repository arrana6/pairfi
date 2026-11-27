import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { approveDraft, handleChat, updateDraft } from "../chat/orchestrator.ts";
import { liveAutonomousGate } from "../config.ts";
import { TradingError } from "../domain/errors.ts";
import { rootDir, webDir } from "../paths.ts";
import type { TradingSystem } from "../system.ts";

export type RunningServer = {
  url: string;
  port: number;
  close: () => Promise<void>;
};

export function startServer(system: TradingSystem, host: string, port: number): Promise<RunningServer> {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://${host}`);
      if ((req.method ?? "GET") === "GET" && (serveStatic(url.pathname, res) || serveSwap(url.pathname, res))) return;
      const result = await route(system, req.method ?? "GET", url, await readBody(req));
      if ((req.method ?? "GET") !== "GET") {
        system.store.endTransaction();
        system.store.checkpoint();
      }
      send(res, result.status, result.body);
    } catch (error) {
      if (error instanceof TradingError) {
        send(res, error.status, { error: { code: error.code, message: error.message, ...(error.details ?? {}) } });
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      send(res, 500, { error: { code: "INTERNAL", message } });
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const address = server.address();
      const bound = typeof address === "object" && address ? address.port : port;
      resolve({
        url: `http://${host}:${bound}`,
        port: bound,
        close: () =>
          new Promise((done, fail) => {
            server.close((error) => (error ? fail(error) : done()));
          }),
      });
    });
  });
}

async function route(system: TradingSystem, method: string, url: URL, body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  const path = url.pathname.replace(/\/$/, "") || "/";
  const { engine, flags } = system;

  if (method === "GET" && path === "/health") return { status: 200, body: { ok: true, service: "pairfi-trading-system", terminal: true } };
  if (method === "GET" && path === "/v1/flags") {
    const gate = liveAutonomousGate(flags);
    return {
      status: 200,
      body: {
        executionMode: flags.executionMode,
        liveAutonomousEnabled: flags.liveAutonomousEnabled,
        productionRouteVerified: flags.productionRouteVerified,
        scopedWalletDelegationVerified: flags.scopedWalletDelegationVerified,
        discoverySource: flags.discoverySource,
        discoveryFixture: system.discovery.fixtureLabel,
        evidenceSource: flags.evidenceSource,
        evidenceFixture: system.evidence.fixtureLabel,
        venue: system.venue.kind,
        venueLabel: system.venue.label,
        liveExecution: "disabled",
        paperWallet: engine.paperIdentity(),
        gate,
        llm: process.env.PAIRFI_TS_LLM_API_KEY?.trim() ? "configured" : "fallback",
        mainnet: "disabled",
        chainId: 46630,
      },
    };
  }
  if (method === "GET" && path === "/v1/session") {
    return { status: 200, body: { ...engine.paperIdentity(), executionMode: flags.executionMode, liveExecution: "disabled" } };
  }
  if (method === "GET" && path === "/v1/markets") return { status: 200, body: { markets: await engine.listMarkets() } };
  if (method === "GET" && path === "/v1/orders") {
    return {
      status: 200,
      body: {
        orders: engine.listOrders({
          wallet: url.searchParams.get("wallet") ?? undefined,
          agentId: url.searchParams.get("agentId") ?? undefined,
          mode: url.searchParams.get("mode") ?? undefined,
        }),
      },
    };
  }
  if (method === "GET" && path === "/v1/agents") {
    return { status: 200, body: { agents: engine.listAgents(url.searchParams.get("owner") ?? undefined) } };
  }
  if (method === "GET" && path === "/v1/balances") {
    const wallet = url.searchParams.get("wallet");
    if (!wallet) throw new TradingError("WALLET_REQUIRED", "wallet query parameter is required");
    return { status: 200, body: { balances: engine.balances(wallet) } };
  }
  if (method === "GET" && path === "/v1/events") {
    const pairId = url.searchParams.get("pairId");
    if (!pairId) throw new TradingError("MARKET_REQUIRED", "pairId query parameter is required");
    return { status: 200, body: { events: system.store.listEvents(pairId), fixtureLabel: "fixture:events.inbox.v1" } };
  }
  if (method === "GET" && path === "/v1/audit") {
    return {
      status: 200,
      body: { audit: engine.listAudit({ entityId: url.searchParams.get("entityId") ?? undefined, action: url.searchParams.get("action") ?? undefined }) },
    };
  }

  const market = path.match(/^\/v1\/markets\/([^/]+)$/);
  if (method === "GET" && market) {
    const found = await engine.getMarket(decodeURIComponent(market[1]));
    if (!found) throw new TradingError("MARKET_NOT_FOUND", "Market not found", 404);
    return { status: 200, body: { market: found } };
  }
  const chart = path.match(/^\/v1\/markets\/([^/]+)\/chart$/);
  if (method === "GET" && chart) {
    return { status: 200, body: { candles: await system.discovery.getChart(decodeURIComponent(chart[1])), fixtureLabel: system.discovery.fixtureLabel } };
  }
  const evidence = path.match(/^\/v1\/markets\/([^/]+)\/evidence$/);
  if (method === "POST" && evidence) return { status: 200, body: await engine.analyze(decodeURIComponent(evidence[1])) };

  if (method === "POST" && path === "/v1/quotes") {
    return { status: 201, body: { quote: engine.requestQuote(body as never) } };
  }
  const refreshQuote = path.match(/^\/v1\/quotes\/([^/]+)\/refresh$/);
  if (method === "POST" && refreshQuote) return { status: 201, body: { quote: engine.refreshQuote(decodeURIComponent(refreshQuote[1])) } };
  const expireQuote = path.match(/^\/v1\/demo\/quotes\/([^/]+)\/expire$/);
  if (method === "POST" && expireQuote) return { status: 200, body: { quote: engine.expireQuoteForDemo(decodeURIComponent(expireQuote[1])) } };
  const quoteById = path.match(/^\/v1\/quotes\/([^/]+)$/);
  if (method === "GET" && quoteById) return { status: 200, body: { quote: engine.describeQuote(decodeURIComponent(quoteById[1])) } };
  const intent = path.match(/^\/v1\/quotes\/([^/]+)\/intent$/);
  if (method === "GET" && intent) {
    const wallet = url.searchParams.get("wallet");
    if (!wallet) throw new TradingError("WALLET_REQUIRED", "wallet query parameter is required");
    return { status: 200, body: engine.intentForQuote(decodeURIComponent(intent[1]), wallet) };
  }
  if (method === "POST" && path === "/v1/orders") return { status: 201, body: { order: engine.executeSigned(body as never) } };
  if (method === "POST" && path === "/v1/paper/sign") return { status: 200, body: engine.paperSign(String(body.message ?? "")) };
  if (method === "POST" && path === "/v1/copilot/proposals") return { status: 201, body: await engine.propose(body as never) };
  if (method === "POST" && path === "/v1/demo/replay") return { status: 201, body: engine.replayDemo(body as never) };
  const proposalRefresh = path.match(/^\/v1\/copilot\/proposals\/([^/]+)\/refresh$/);
  if (method === "POST" && proposalRefresh) return { status: 200, body: engine.refreshProposal(decodeURIComponent(proposalRefresh[1])) };
  const proposal = path.match(/^\/v1\/copilot\/proposals\/([^/]+)$/);
  if (method === "GET" && proposal) return { status: 200, body: engine.proposalView(decodeURIComponent(proposal[1])) };
  if (method === "POST" && path === "/v1/agents") return { status: 201, body: { agent: engine.createAgent(body as never) } };
  if (method === "POST" && path === "/v1/events") return { status: 201, body: { event: engine.ingestEvent(body as never) } };
  if (method === "POST" && path === "/v1/autonomous/live-attempt") {
    await engine.attemptLiveAutonomous(String(body.agentId ?? ""));
  }
  if (method === "POST" && path === "/v1/worker/tick") return { status: 200, body: { results: await engine.tickAll() } };
  if (method === "POST" && path === "/v1/chat") return { status: 200, body: await handleChat(system, body as never) };
  if (method === "POST" && path === "/v1/chat/draft") return { status: 200, body: updateDraft(system, body as never) };
  if (method === "POST" && path === "/v1/chat/approve") return { status: 201, body: approveDraft(system, body as never) };

  const agent = path.match(/^\/v1\/agents\/([^/]+)$/);
  if (method === "GET" && agent) return { status: 200, body: engine.agentDetail(decodeURIComponent(agent[1])) };
  const pause = path.match(/^\/v1\/agents\/([^/]+)\/pause$/);
  if (method === "POST" && pause) return { status: 200, body: engine.pauseAgent(decodeURIComponent(pause[1]), String(body.owner ?? "")) };
  const resume = path.match(/^\/v1\/agents\/([^/]+)\/resume$/);
  if (method === "POST" && resume) return { status: 200, body: engine.resumeAgent(decodeURIComponent(resume[1]), String(body.owner ?? "")) };
  const permIntent = path.match(/^\/v1\/agents\/([^/]+)\/permissions\/intent$/);
  if (method === "POST" && permIntent) {
    return { status: 200, body: engine.delegationIntent(decodeURIComponent(permIntent[1]), body as never) };
  }
  const perm = path.match(/^\/v1\/agents\/([^/]+)\/permissions$/);
  if (method === "POST" && perm) {
    return { status: 201, body: { permission: engine.grantPermission(decodeURIComponent(perm[1]), body as never) } };
  }
  const revokeIntent = path.match(/^\/v1\/agents\/([^/]+)\/revoke\/intent$/);
  if (method === "POST" && revokeIntent) {
    return {
      status: 200,
      body: engine.revocationIntent(decodeURIComponent(revokeIntent[1]), String(body.owner ?? ""), String(body.nonce ?? "")),
    };
  }
  const revoke = path.match(/^\/v1\/agents\/([^/]+)\/revoke$/);
  if (method === "POST" && revoke) {
    return { status: 200, body: { permission: engine.revokePermission(decodeURIComponent(revoke[1]), body as never) } };
  }
  const order = path.match(/^\/v1\/orders\/([^/]+)$/);
  if (method === "GET" && order) return { status: 200, body: engine.getOrder(decodeURIComponent(order[1])) };

  throw new TradingError("NOT_FOUND", `No route for ${method} ${path}`, 404);
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(payload) });
  res.end(payload);
}

async function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  if (req.method === "GET" || req.method === "HEAD") return {};
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 1_000_000) throw new TradingError("BODY_TOO_LARGE", "Request body exceeds 1MB", 413);
    chunks.push(buffer);
  }
  if (chunks.length === 0) return {};
  const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TradingError("BODY_INVALID", "JSON object body is required");
  }
  return parsed as Record<string, unknown>;
}

const STATIC_FILES = new Map<string, string>([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/app.js", "app.js"],
  ["/styles.css", "styles.css"],
  ["/beta", "beta.html"],
  ["/beta/", "beta.html"],
  ["/beta.html", "beta.html"],
  ["/beta.js", "beta.js"],
  ["/beta.css", "beta.css"],
]);

const swapRoot = path.join(rootDir, "testnet", "dist");

function serveSwap(pathname: string, res: http.ServerResponse): boolean {
  if (pathname !== "/swap" && !pathname.startsWith("/swap/")) return false;
  const rel = pathname === "/swap" || pathname === "/swap/" ? "index.html" : decodeURIComponent(pathname.slice("/swap/".length));
  if (!rel || rel.includes("\0") || rel.split("/").includes("..")) return false;
  const file = path.resolve(swapRoot, rel);
  const root = path.resolve(swapRoot);
  if (file !== root && !file.startsWith(root + path.sep)) return false;
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    const note = "<!doctype html><title>PairFi Swap</title><p>Build the swap page with <code>npm run build:swap</code> in trading-system.</p>";
    res.writeHead(503, { "content-type": "text/html; charset=utf-8" });
    res.end(note);
    return true;
  }
  const ext = path.extname(file);
  const type = ext === ".css" ? "text/css; charset=utf-8" : ext === ".js" ? "text/javascript; charset=utf-8" : ext === ".html" ? "text/html; charset=utf-8" : "application/octet-stream";
  const payload = fs.readFileSync(file);
  res.writeHead(200, { "content-type": type, "content-length": payload.length, "cache-control": "no-store" });
  res.end(payload);
  return true;
}

function serveStatic(pathname: string, res: http.ServerResponse): boolean {
  const name = STATIC_FILES.get(pathname);
  if (!name) return false;
  const file = path.resolve(webDir, name);
  if (!file.startsWith(webDir + path.sep) && file !== path.join(webDir, name)) return false;
  if (!fs.existsSync(file)) return false;
  const ext = path.extname(file);
  const type = ext === ".css" ? "text/css; charset=utf-8" : ext === ".js" ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8";
  const payload = fs.readFileSync(file);
  res.writeHead(200, { "content-type": type, "content-length": payload.length, "cache-control": "no-store" });
  res.end(payload);
  return true;
}
