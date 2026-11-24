import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { addressFromPrivateKey, personalSign } from "../adapters/wallet/signature.ts";
import { loadFlags } from "../config.ts";
import { TradingError } from "../domain/errors.ts";
import { TEST_MARKET_WETH } from "../domain/robinhood.ts";
import { fixturesDir, rootDir } from "../paths.ts";
import { startServer, type RunningServer } from "../http/server.ts";
import { openTradingSystem, type TradingSystem } from "../system.ts";

type Proof = { id: string; ok: boolean; detail: Record<string, unknown> };

export async function runDemo(): Promise<{ ok: boolean; proofs: Proof[] }> {
  const dbPath = path.join(rootDir, "data", "demo.sqlite");
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(dbPath + suffix, { force: true });
  const flags = loadFlags({
    databasePath: dbPath,
    executionMode: "paper",
    liveAutonomousEnabled: false,
    productionRouteVerified: false,
    scopedWalletDelegationVerified: false,
    discoverySource: "fixture",
    evidenceSource: "fixture",
    workerPollMs: 200,
  });
  const system = openTradingSystem(flags);
  const server = await startServer(system, "127.0.0.1", 0);
  const wallet = addressFromPrivateKey(flags.paperSignerKey);
  const proofs: Proof[] = [];
  const workers: ChildProcess[] = [];
  try {
    proofs.push(await manualProof(server, wallet, flags.paperSignerKey));
    proofs.push(await copilotProof(server, wallet, flags.paperSignerKey));
    const agents = await createAgents(server, wallet, flags.paperSignerKey);
    proofs.push(await liveGateProof(server, agents.good));

    await server.close();
    const fillsBefore = system.store.countFills();
    const worker = startWorker(dbPath);
    workers.push(worker);
    system.engine.ingestEvent({
      id: "demo_listing",
      kind: "verified_listing",
      pairId: TEST_MARKET_WETH,
      payload: { market: "WETH/USDG", chainId: 46630, note: "Fixture verified listing" },
      sourceLabel: "fixture:events.inbox.v1",
    });
    system.engine.ingestEvent({
      id: "demo_kol",
      kind: "kol_post",
      pairId: TEST_MARKET_WETH,
      payload: { handle: "pairfi_research", topic: "WETH", text: "Fixture KOL post about WETH liquidity" },
      sourceLabel: "fixture:events.inbox.v1",
    });
    await waitFor(() => orders(system, agents.good).some((order) => order.side === "BUY" && order.status === "SETTLED"));
    await waitFor(() => orders(system, agents.limit).some((order) => order.status === "SKIPPED"));
    await waitFor(() => orders(system, agents.revoked).some((order) => order.status === "BLOCKED"));
    const afterEntry = snapshot(system, agents);
    await stopChild(worker);

    const restarted = startWorker(dbPath);
    workers.push(restarted);
    await delay(1200);
    const afterRestart = snapshot(system, agents);
    if (afterRestart.fills !== afterEntry.fills || afterRestart.orders !== afterEntry.orders) {
      throw new Error(`Restart duplicated work. before=${JSON.stringify(afterEntry)} after=${JSON.stringify(afterRestart)}`);
    }

    system.engine.ingestEvent({
      id: "demo_wallet_sale",
      kind: "confirmed_wallet_sale",
      pairId: TEST_MARKET_WETH,
      payload: { wallet: "0xabc0000000000000000000000000000000000def", side: "SELL", note: "Fixture confirmed wallet sale" },
      sourceLabel: "fixture:events.inbox.v1",
    });
    await waitFor(() => orders(system, agents.good).some((order) => order.side === "SELL" && order.status === "SETTLED"));
    const afterExit = snapshot(system, agents);
    await stopChild(restarted);

    const finalWorker = startWorker(dbPath);
    workers.push(finalWorker);
    await delay(1200);
    const afterExitRestart = snapshot(system, agents);
    await stopChild(finalWorker);
    if (afterExitRestart.fills !== afterExit.fills || afterExitRestart.orders !== afterExit.orders) {
      throw new Error("Exit restart duplicated an order or fill");
    }

    const goodOrders = orders(system, agents.good);
    const limitOrder = orders(system, agents.limit)[0];
    const revokedOrder = orders(system, agents.revoked)[0];
    proofs.push({
      id: "autonomous-entry-exit",
      ok: goodOrders.filter((order) => order.status === "SETTLED").length === 2 && system.store.getAgent(agents.good)?.status === "completed",
      detail: {
        browserClosed: true,
        workerRestarts: 2,
        buy: goodOrders.find((order) => order.side === "BUY"),
        sell: goodOrders.find((order) => order.side === "SELL"),
        fillsAdded: afterExit.fills - fillsBefore,
      },
    });
    proofs.push({
      id: "limit-skip",
      ok: limitOrder?.status === "SKIPPED" && (limitOrder.skipReason ?? "").includes("MAX_NOTIONAL_EXCEEDED"),
      detail: { orderId: limitOrder?.id, status: limitOrder?.status, skipReason: limitOrder?.skipReason, txRef: limitOrder?.txRef },
    });
    proofs.push({
      id: "revoked-blocks-submission",
      ok: revokedOrder?.status === "BLOCKED" && (revokedOrder.skipReason ?? "").includes("PERMISSION_REVOKED") && !revokedOrder?.txRef,
      detail: {
        orderId: revokedOrder?.id,
        status: revokedOrder?.status,
        skipReason: revokedOrder?.skipReason,
        audit: system.store.listAudit({ entityId: agents.revoked }).map((row) => row.action),
      },
    });
    proofs.push({
      id: "worker-restart-idempotent",
      ok: afterRestart.fills === afterEntry.fills && afterExitRestart.fills === afterExit.fills,
      detail: { afterEntry, afterRestart, afterExit, afterExitRestart },
    });
  } finally {
    await Promise.all(workers.map((worker) => stopChild(worker)));
    system.close();
  }
  return { ok: proofs.every((proof) => proof.ok), proofs };
}

async function manualProof(server: RunningServer, wallet: string, key: string): Promise<Proof> {
  const bought = await signedOrder(server, wallet, key, { pairId: TEST_MARKET_WETH, side: "BUY", notionalUsd: "250", slippageBps: 50 }, "manual");
  const sold = await signedOrder(
    server,
    wallet,
    key,
    { pairId: TEST_MARKET_WETH, side: "SELL", amountIn: bought.order.amountOut, slippageBps: 50 },
    "manual",
  );
  const quote = bought.quote as Record<string, unknown>;
  const ok = bought.order.status === "SETTLED" && sold.order.status === "SETTLED" && Boolean(quote.price && quote.expectedOut && quote.fee && quote.route && quote.expiresAt);
  return {
    id: "manual-buy-sell",
    ok,
    detail: {
      quote: { price: quote.price, expectedOut: quote.expectedOut, fee: quote.fee, slippageBps: quote.slippageBps, expiresAt: quote.expiresAt, route: quote.route },
      buy: { id: bought.order.id, status: bought.order.status, txRef: bought.order.txRef, amountOut: bought.order.amountOut },
      sell: { id: sold.order.id, status: sold.order.status, txRef: sold.order.txRef, amountOut: sold.order.amountOut },
    },
  };
}

async function copilotProof(server: RunningServer, wallet: string, key: string): Promise<Proof> {
  const proposal = await api(server, "POST", "/v1/copilot/proposals", {
    pairId: TEST_MARKET_WETH,
    side: "BUY",
    notionalUsd: "80",
    slippageBps: 50,
  });
  const evidence = proposal.evidence as { fixtureLabel: string; signals: unknown[]; citations: unknown[]; riskNotes: string[] };
  if (proposal.autoExecute !== false) throw new Error("Copilot proposal auto-executed");
  const quoteId = (proposal.quote as { quoteId: string }).quoteId;
  const intent = await api(server, "GET", `/v1/quotes/${quoteId}/intent?wallet=${wallet}`);
  const signature = personalSign(String(intent.message), key);
  const executed = await api(server, "POST", "/v1/orders", {
    mode: "copilot",
    quoteId,
    proposalId: proposal.proposalId,
    wallet,
    signature,
  });
  const order = executed.order as { id: string; status: string; txRef: string; evidence: { fixtureLabel?: string } };
  return {
    id: "copilot-sign-then-execute",
    ok: order.status === "SETTLED" && evidence.fixtureLabel === "evidence.engine.pending.v1" && order.evidence?.fixtureLabel === evidence.fixtureLabel,
    detail: {
      proposalId: proposal.proposalId,
      autoExecute: proposal.autoExecute,
      evidence: { fixtureLabel: evidence.fixtureLabel, signals: evidence.signals.length, citations: evidence.citations.length, riskNotes: evidence.riskNotes },
      order,
    },
  };
}

async function createAgents(server: RunningServer, wallet: string, key: string): Promise<{ good: string; limit: string; revoked: string }> {
  const strategy = JSON.parse(fs.readFileSync(path.join(fixturesDir, "strategy.listing-cycle.json"), "utf8"));
  const good = await createAgent(server, wallet, key, "listing-cycle", strategy, {
    maxNotionalUsd: "1000",
    totalSpendCapUsd: "5000",
    dailySpendCapUsd: "5000",
    maxSlippageBps: 100,
    nonce: "demo-good",
  });
  const limit = await createAgent(server, wallet, key, "capped", strategy, {
    maxNotionalUsd: "10",
    totalSpendCapUsd: "10",
    dailySpendCapUsd: "10",
    maxSlippageBps: 100,
    nonce: "demo-limit",
  });
  const revoked = await createAgent(server, wallet, key, "revoked", strategy, {
    maxNotionalUsd: "1000",
    totalSpendCapUsd: "5000",
    dailySpendCapUsd: "5000",
    maxSlippageBps: 100,
    nonce: "demo-revoked",
  });
  const revokeIntent = await api(server, "POST", `/v1/agents/${revoked}/revoke/intent`, { owner: wallet, nonce: "demo-revoke" });
  const signature = personalSign(String(revokeIntent.message), key);
  const revokedPermission = await api(server, "POST", `/v1/agents/${revoked}/revoke`, { owner: wallet, nonce: "demo-revoke", signature });
  if (!(revokedPermission.permission as { revokedAt: string | null }).revokedAt) throw new Error("Revocation did not persist");
  return { good, limit, revoked };
}

async function liveGateProof(server: RunningServer, agentId: string): Promise<Proof> {
  const response = await fetch(`${server.url}/v1/autonomous/live-attempt`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ agentId }),
  });
  const body = (await response.json()) as { error?: { code?: string; unmet?: string[] } };
  return {
    id: "live-autonomous-gate",
    ok: response.status === 403 && body.error?.code === "LIVE_AUTONOMOUS_GATE_CLOSED" && (body.error.unmet?.length ?? 0) >= 4,
    detail: { status: response.status, error: body.error },
  };
}

async function createAgent(
  server: RunningServer,
  wallet: string,
  key: string,
  name: string,
  strategy: unknown,
  limits: { maxNotionalUsd: string; totalSpendCapUsd: string; dailySpendCapUsd: string; maxSlippageBps: number; nonce: string },
): Promise<string> {
  const created = await api(server, "POST", "/v1/agents", { owner: wallet, name, strategy });
  const agentId = (created.agent as { id: string }).id;
  const permission = {
    owner: wallet,
    allowedMarkets: [TEST_MARKET_WETH],
    allowedSides: ["BUY", "SELL"],
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    ...limits,
  };
  const intent = await api(server, "POST", `/v1/agents/${agentId}/permissions/intent`, permission);
  const signature = personalSign(String(intent.message), key);
  await api(server, "POST", `/v1/agents/${agentId}/permissions`, { ...permission, signature });
  return agentId;
}

async function signedOrder(
  server: RunningServer,
  wallet: string,
  key: string,
  quoteBody: Record<string, unknown>,
  mode: "manual" | "copilot",
): Promise<{ quote: Record<string, unknown>; order: { id: string; status: string; txRef: string | null; amountOut: string | null } }> {
  const quoted = await api(server, "POST", "/v1/quotes", quoteBody);
  const quote = quoted.quote as Record<string, unknown>;
  const intent = await api(server, "GET", `/v1/quotes/${quote.quoteId}/intent?wallet=${wallet}`);
  const signature = personalSign(String(intent.message), key);
  const executed = await api(server, "POST", "/v1/orders", { mode, quoteId: quote.quoteId, wallet, signature });
  return { quote, order: executed.order as { id: string; status: string; txRef: string | null; amountOut: string | null } };
}

async function api(server: RunningServer, method: string, pathname: string, body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(`${server.url}${pathname}`, {
    method,
    headers: { "content-type": "application/json", accept: "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = (await response.json()) as Record<string, unknown>;
  if (!response.ok) {
    throw new TradingError("DEMO_REQUEST_FAILED", `${method} ${pathname} -> ${response.status} ${JSON.stringify(payload)}`, response.status);
  }
  return payload;
}

function startWorker(dbPath: string): ChildProcess {
  const child = spawn(process.execPath, ["--experimental-strip-types", path.join(rootDir, "src", "cli.ts"), "worker"], {
    cwd: rootDir,
    env: {
      ...process.env,
      PAIRFI_TS_DATABASE_PATH: dbPath,
      PAIRFI_TS_WORKER_POLL_MS: "200",
      PAIRFI_TS_EXECUTION_MODE: "paper",
      PAIRFI_TS_LIVE_AUTONOMOUS: "false",
      PAIRFI_TS_PRODUCTION_ROUTE_VERIFIED: "false",
      PAIRFI_TS_SCOPED_WALLET_DELEGATION_VERIFIED: "false",
      PAIRFI_TS_DISCOVERY_SOURCE: "fixture",
      PAIRFI_TS_EVIDENCE_SOURCE: "fixture",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr?.on("data", () => undefined);
  child.stdout?.on("data", () => undefined);
  return child;
}

function orders(system: TradingSystem, agentId: string) {
  return system.store.listOrders({ agentId });
}

function snapshot(system: TradingSystem, agents: { good: string; limit: string; revoked: string }) {
  return {
    fills: system.store.countFills(),
    orders: system.store.countOrders(),
    good: orders(system, agents.good).map((order) => `${order.side}:${order.status}`),
    limit: orders(system, agents.limit).map((order) => order.status),
    revoked: orders(system, agents.revoked).map((order) => order.status),
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 12_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await delay(100);
  }
  throw new Error("Timed out waiting for the worker");
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, 3_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
