import http from "node:http";
import { liveAutonomousGate } from "../config.ts";
import { TradingError } from "../domain/errors.ts";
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
      const result = await route(system, req.method ?? "GET", url, await readBody(req));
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

  if (method === "GET" && path === "/health") return { status: 200, body: { ok: true, service: "pairfi-trading-system" } };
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
        gate,
      },
    };
  }
  if (method === "GET" && path === "/v1/markets") return { status: 200, body: { markets: await engine.listMarkets() } };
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
  const evidence = path.match(/^\/v1\/markets\/([^/]+)\/evidence$/);
  if (method === "POST" && evidence) return { status: 200, body: await engine.analyze(decodeURIComponent(evidence[1])) };

  if (method === "POST" && path === "/v1/quotes") {
    return { status: 201, body: { quote: engine.requestQuote(body as never) } };
  }
  const intent = path.match(/^\/v1\/quotes\/([^/]+)\/intent$/);
  if (method === "GET" && intent) {
    const wallet = url.searchParams.get("wallet");
    if (!wallet) throw new TradingError("WALLET_REQUIRED", "wallet query parameter is required");
    return { status: 200, body: engine.intentForQuote(decodeURIComponent(intent[1]), wallet) };
  }
  if (method === "POST" && path === "/v1/orders") return { status: 201, body: { order: engine.executeSigned(body as never) } };
  if (method === "POST" && path === "/v1/copilot/proposals") return { status: 201, body: await engine.propose(body as never) };
  if (method === "POST" && path === "/v1/agents") return { status: 201, body: { agent: engine.createAgent(body as never) } };
  if (method === "POST" && path === "/v1/events") return { status: 201, body: { event: engine.ingestEvent(body as never) } };
  if (method === "POST" && path === "/v1/autonomous/live-attempt") {
    engine.attemptLiveAutonomous(String(body.agentId ?? ""));
  }
  if (method === "POST" && path === "/v1/worker/tick") return { status: 200, body: { results: await engine.tickAll() } };

  const agent = path.match(/^\/v1\/agents\/([^/]+)$/);
  if (method === "GET" && agent) {
    const row = system.store.getAgent(decodeURIComponent(agent[1]));
    if (!row) throw new TradingError("AGENT_NOT_FOUND", "Agent not found", 404);
    const permission = system.store.getPermission(row.id);
    return {
      status: 200,
      body: {
        agent: { id: row.id, owner: row.owner, name: row.name, status: row.status, cycle: row.cycle, strategy: row.strategy },
        permission: permission
          ? {
              allowedMarkets: permission.allowedMarkets,
              allowedSides: permission.allowedSides,
              maxNotionalUsdMicro: permission.maxNotionalUsdMicro,
              totalSpendCapUsdMicro: permission.totalSpendCapUsdMicro,
              dailySpendCapUsdMicro: permission.dailySpendCapUsdMicro,
              maxSlippageBps: permission.maxSlippageBps,
              expiresAt: permission.expiresAt,
              revokedAt: permission.revokedAt,
              revision: permission.revision,
            }
          : null,
        orders: enginePublicOrders(system, row.id),
      },
    };
  }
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

function enginePublicOrders(system: TradingSystem, agentId: string) {
  return system.store.listOrders({ agentId }).map((order) => ({
    id: order.id,
    status: order.status,
    side: order.side,
    skipReason: order.skipReason,
    txRef: order.txRef,
  }));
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
