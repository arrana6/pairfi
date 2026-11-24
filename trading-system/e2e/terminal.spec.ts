import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect, test, type Page } from "@playwright/test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const databasePath = "/tmp/pairfi-terminal-e2e/trading.sqlite";
const base = "http://127.0.0.1:4781";
const WETH = "0x46630a11e0000000000000000000000000000001";
const WBTC = "0x46630a11e0000000000000000000000000000002";
const SALE_WALLET = "0xabc0000000000000000000000000000000000def";

let worker: ChildProcess | null = null;
let workerLog = "";

test.describe.configure({ mode: "serial" });

test.beforeAll(() => {
  worker = startWorker();
});

test.afterAll(async () => {
  await stopWorker(worker);
});

test("manual paper buy and sell settle and stay in history", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("paper-badge")).toBeVisible();
  await expect(page.getByTestId("fixture-badge")).toContainText("discovery.robinhood-testnet.v1");
  await expect(page.getByTestId("live-disabled")).toHaveText(/Live execution disabled/);
  await page.getByTestId("market-WETH/USDG").click();
  await page.getByTestId("side-buy").click();
  await page.getByTestId("manual-amount").fill("250");
  await page.getByTestId("manual-slippage").fill("50");
  await page.getByTestId("request-quote").click();
  await expect(page.getByTestId("quote-price")).not.toHaveText("");
  await expect(page.getByTestId("quote-output")).not.toHaveText("");
  await expect(page.getByTestId("quote-fee")).toContainText("USDG");
  await expect(page.getByTestId("quote-slippage")).toContainText("50");
  await expect(page.getByTestId("quote-min")).not.toHaveText("");
  await expect(page.getByTestId("quote-expiry")).toContainText("s");
  await expect(page.getByTestId("quote-route")).toContainText("Uniswap");
  await expect(page.getByTestId("intent-message")).toContainText("PairFi Trading Intent");
  await expect(page.getByTestId("submit-order")).toBeDisabled();
  await page.getByTestId("sign-intent").click();
  await expect(page.getByTestId("signature")).toContainText("0x");
  await page.getByTestId("submit-order").click();
  await expect(page.getByTestId("settlement")).toContainText("SETTLED");
  await expect(page.getByTestId("tx-ref")).toContainText("paper:46630:");
  await page.screenshot({ path: "/opt/cursor/artifacts/manual_buy_settled.png", fullPage: true });

  await page.getByTestId("side-sell").click();
  await page.getByTestId("manual-amount").fill("0.05");
  await page.getByTestId("request-quote").click();
  await expect(page.getByTestId("intent-message")).toContainText("side:SELL");
  await page.getByTestId("sign-intent").click();
  await page.getByTestId("submit-order").click();
  await expect(page.getByTestId("settlement")).toContainText("SETTLED");
  await expect(page.getByTestId("order-row").filter({ hasText: "SETTLED" })).toHaveCount(2);
  await page.screenshot({ path: "/opt/cursor/artifacts/manual_sell_history.png", fullPage: true });
});

test("copilot shows labeled evidence and replaces an expired quote before signing", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("tab-copilot").click();
  await page.getByTestId("market-WETH/USDG").click();
  await page.getByTestId("copilot-notional").fill("100");
  await page.getByTestId("request-analysis").click();
  await expect(page.getByTestId("copilot-rationale")).toContainText("WETH/USDG");
  await expect(page.getByTestId("copilot-evidence")).toContainText("evidence.engine.pending.v1");
  await expect(page.getByTestId("evidence-signal").first()).toBeVisible();
  await expect(page.getByTestId("sign-intent")).toBeDisabled();
  await expect(page.getByTestId("order-row").filter({ hasText: "copilot" })).toHaveCount(0);
  await page.screenshot({ path: "/opt/cursor/artifacts/copilot_proposal.png", fullPage: true });

  await page.getByTestId("demo-expire-quote").click();
  await expect(page.getByTestId("quote-expired")).toBeVisible();
  await expect(page.getByTestId("sign-intent")).toBeDisabled();
  await page.screenshot({ path: "/opt/cursor/artifacts/copilot_quote_expired.png", fullPage: true });

  await page.getByTestId("refresh-quote").click();
  await expect(page.getByTestId("fresh-quote")).toBeVisible();
  await expect(page.getByTestId("quote-expired")).toBeHidden();
  await page.getByTestId("approve-proposal").check();
  await expect(page.getByTestId("sign-intent")).toBeEnabled();
  await page.getByTestId("sign-intent").click();
  await page.getByTestId("submit-order").click();
  await expect(page.getByTestId("settlement")).toContainText("SETTLED");
  await expect(page.getByTestId("tx-ref")).toContainText("paper:46630:");
  await expect(page.getByTestId("order-row").filter({ hasText: "copilot" })).toHaveCount(1);
  await page.screenshot({ path: "/opt/cursor/artifacts/copilot_settled.png", fullPage: true });
});

test("custom agent keeps trading after the browser closes", async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: { dir: "/tmp/pairfi-terminal-e2e/video", size: { width: 1440, height: 900 } },
  });
  const page = await context.newPage();
  await page.goto(base);
  await page.getByTestId("tab-autonomous").click();
  await page.getByTestId("template-chart").click();
  await expect(page.getByTestId("entry-condition")).toHaveCount(4);
  await expect(page.getByTestId("exit-condition")).toHaveCount(2);
  await page.getByTestId("template-blank").click();
  await expect(page.getByTestId("entry-condition")).toHaveCount(0);
  await buildCustomEventAgent(page, "listing-cycle", "1000");
  await page.screenshot({ path: "/opt/cursor/artifacts/autonomous_builder_activated.png", fullPage: true });
  const agentId = (await page.locator("[data-testid='agent-card']", { hasText: "listing-cycle" }).getByTestId("agent-id").innerText()).trim();
  const video = page.video();
  await context.close();
  if (video) {
    await fs.copyFile(await video.path(), "/opt/cursor/artifacts/autonomous_agent_created.webm");
  }
  await browser.close();

  await replayApi("verified_listing", { market: "WETH/USDG" });
  await replayApi("kol_post", { handle: "pairfi_research", topic: "WETH", text: "Fixture KOL replay" });
  await waitForOrder(agentId, "BUY", "SETTLED");
  await replayApi("confirmed_wallet_sale", { wallet: SALE_WALLET, side: "SELL" });
  const finished = await waitForOrder(agentId, "SELL", "SETTLED");
  expect(finished.agent.status).toBe("completed");
  expect(finished.orders.filter((order: { status: string }) => order.status === "SETTLED")).toHaveLength(2);
  expect(finished.evaluations.some((row: { decision: string }) => row.decision === "entry")).toBe(true);
  expect(finished.evaluations.some((row: { decision: string }) => row.decision === "exit")).toBe(true);

  const settledBefore = (await listOrders()).filter((order) => order.status === "SETTLED").length;
  await stopWorker(worker);
  worker = startWorker();
  await delay(2200);
  const settledAfter = (await listOrders()).filter((order) => order.status === "SETTLED").length;
  expect(settledAfter).toBe(settledBefore);

  const reopened = await chromium.launch();
  const again = await reopened.newPage({ viewport: { width: 1440, height: 900 } });
  await again.goto(base);
  await again.getByTestId("tab-autonomous").click();
  await again.locator("[data-testid='agent-card']", { hasText: "listing-cycle" }).locator("b").click();
  await expect(again.getByTestId("decision-history")).toContainText("entry");
  await expect(again.getByTestId("decision-history")).toContainText("exit");
  await expect(again.getByTestId("decision-history")).toContainText("discovery.robinhood-testnet.v1");
  await expect(again.getByTestId("agent-order").filter({ hasText: "SETTLED" })).toHaveCount(2);
  await expect(again.getByTestId("agent-status").filter({ hasText: "completed" })).toBeVisible();
  await again.screenshot({ path: "/opt/cursor/artifacts/autonomous_history_after_reopen.png", fullPage: true });
  await reopened.close();
});

test("limits, pause, and revoke are blocked by the worker", async ({ page }) => {
  await page.goto("/");
  await buildCustomEventAgent(page, "limit-agent", "10", WBTC, "limit_desk");
  await replayUi(page, "verified_listing", "limit_desk");
  await replayUi(page, "kol_post", "limit_desk");
  await page.locator("[data-testid='agent-card']", { hasText: "limit-agent" }).locator("b").click();
  await expect(page.getByTestId("decision-reason").filter({ hasText: "MAX_NOTIONAL_EXCEEDED" })).toBeVisible();
  await expect(page.getByTestId("agent-order").filter({ hasText: "SKIPPED" }).first()).toBeVisible();
  await expect(page.getByTestId("agent-order").filter({ hasText: "paper:46630:" })).toHaveCount(0);
  await page.screenshot({ path: "/opt/cursor/artifacts/safety_limit_skipped.png", fullPage: true });

  await buildCustomEventAgent(page, "pause-agent", "1000", WBTC, "pause_desk");
  const pauseCard = page.locator("[data-testid='agent-card']", { hasText: "pause-agent" });
  await pauseCard.getByTestId("pause-agent").click();
  await expect(pauseCard.getByTestId("agent-status")).toContainText("paused");
  await replayUi(page, "verified_listing", "pause_desk");
  await replayUi(page, "kol_post", "pause_desk");
  await pauseCard.locator("b").click();
  await expect(page.getByTestId("decision-reason").filter({ hasText: "AGENT_PAUSED" })).toBeVisible();
  await expect(page.getByTestId("agent-order").filter({ hasText: "BLOCKED" }).first()).toBeVisible();
  await page.screenshot({ path: "/opt/cursor/artifacts/safety_paused_blocked.png", fullPage: true });

  await buildCustomEventAgent(page, "revoke-agent", "1000", WBTC, "revoke_desk");
  const revokeCard = page.locator("[data-testid='agent-card']", { hasText: "revoke-agent" });
  await revokeCard.getByTestId("revoke-agent").click();
  await expect(page.getByTestId("revoke-message")).toContainText("PairFi Revoke Delegation");
  await page.getByTestId("sign-revoke").click();
  await page.getByTestId("confirm-revoke").click();
  await expect(revokeCard.getByTestId("agent-status")).toContainText("revoked");
  await replayUi(page, "verified_listing", "revoke_desk");
  await replayUi(page, "kol_post", "revoke_desk");
  await revokeCard.locator("b").click();
  await expect(page.getByTestId("decision-reason").filter({ hasText: "PERMISSION_REVOKED" })).toBeVisible();
  await expect(page.getByTestId("agent-order").filter({ hasText: "BLOCKED" }).first()).toBeVisible();
  const body = await agentByName("revoke-agent");
  expect(body.orders.some((order: { status: string; txRef: string | null }) => order.status === "SETTLED" && order.txRef)).toBe(false);
  await page.screenshot({ path: "/opt/cursor/artifacts/safety_revoked_blocked.png", fullPage: true });
});

async function replayUi(page: Page, kind: string, handle?: string): Promise<void> {
  if (handle) await page.getByTestId("demo-handle").fill(handle);
  await page.getByTestId("demo-event-kind").selectOption(kind);
  await page.getByTestId("replay-event").click();
  await expect(page.getByTestId("demo-log")).toContainText(kind);
}

async function buildCustomEventAgent(page: Page, name: string, maxNotional: string, market = WETH, kolHandle = "pairfi_research"): Promise<void> {
  await page.getByTestId("tab-autonomous").click();
  await page.getByTestId("template-blank").click();
  await page.getByTestId("strategy-name").fill(name);
  await page.getByTestId("strategy-market").selectOption(market);
  await page.getByTestId("entry-op").selectOption("all");
  await page.getByTestId("add-entry-condition").click();
  await page.getByTestId("entry-condition").nth(0).locator("select").first().selectOption("verified_listing");
  await page.getByTestId("add-entry-condition").click();
  await page.getByTestId("entry-condition").nth(1).locator("select").first().selectOption("kol_post");
  await page.getByTestId("entry-condition").nth(1).locator("input").first().fill(kolHandle);
  await page.getByTestId("exit-op").selectOption("any");
  await page.getByTestId("add-exit-condition").click();
  await page.getByTestId("exit-condition").locator("select").first().selectOption("confirmed_wallet_sale");
  await page.getByTestId("entry-notional").fill("100");
  await page.getByTestId("max-notional").fill(maxNotional);
  await page.getByTestId("total-spend").fill("5000");
  await page.getByTestId("daily-spend").fill("5000");
  await page.getByTestId("max-slippage").fill("100");
  await page.getByTestId("review-activation").click();
  await expect(page.getByTestId("authorization-review")).toContainText("BUY, SELL");
  await expect(page.getByTestId("authorization-review")).toContainText(maxNotional);
  await expect(page.getByTestId("delegation-message")).toContainText("PairFi Scoped Delegation");
  await expect(page.getByTestId("activate-agent")).toBeDisabled();
  await page.getByTestId("sign-delegation").click();
  await expect(page.getByTestId("delegation-signature")).toContainText("0x");
  await page.getByTestId("activate-agent").click();
  await expect(page.locator("[data-testid='agent-card']", { hasText: name }).getByTestId("agent-status")).toContainText("active");
}

async function replayApi(kind: string, payload: Record<string, unknown>): Promise<void> {
  const response = await fetch(`${base}/v1/demo/replay`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pairId: WETH, event: { kind, payload, verified: true } }),
  });
  if (!response.ok) throw new Error(await response.text());
}

async function waitForOrder(agentId: string, side: string, status: string): Promise<{ agent: { status: string }; orders: Array<{ side: string; status: string; txRef: string | null }>; evaluations: Array<{ decision: string; reason: string | null }> }> {
  const started = Date.now();
  while (Date.now() - started < 20_000) {
    const body = await agentDetail(agentId);
    if (body.orders.some((order) => order.side === side && order.status === status)) return body;
    await delay(200);
  }
  const health = await fetch(`${base}/health`).then((response) => response.text());
  throw new Error(`Timed out waiting for ${side} ${status} on ${agentId}\n${JSON.stringify(await agentDetail(agentId))}\nhealth ${health}\nworker ${workerLog}`);
}

async function agentDetail(agentId: string) {
  const response = await fetch(`${base}/v1/agents/${agentId}`);
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

async function agentByName(name: string) {
  const response = await fetch(`${base}/v1/agents`);
  const body = await response.json();
  const agent = body.agents.find((item: { name: string }) => item.name === name);
  return agentDetail(agent.id);
}

async function listOrders(): Promise<Array<{ status: string }>> {
  const response = await fetch(`${base}/v1/orders`);
  const body = await response.json();
  return body.orders;
}

function startWorker(): ChildProcess {
  workerLog = "";
  const child = spawn(process.execPath, ["--experimental-strip-types", path.join(root, "src", "cli.ts"), "worker"], {
    cwd: root,
    env: {
      ...process.env,
      PAIRFI_TS_DATABASE_PATH: databasePath,
      PAIRFI_TS_WORKER_POLL_MS: "200",
      PAIRFI_TS_EXECUTION_MODE: "paper",
      PAIRFI_TS_LIVE_AUTONOMOUS: "false",
      PAIRFI_TS_DISCOVERY_SOURCE: "fixture",
      PAIRFI_TS_EVIDENCE_SOURCE: "fixture",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  child.stderr?.on("data", (chunk) => {
    workerLog += chunk.toString();
  });
  return child;
}

async function stopWorker(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      resolve();
    }, 3_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
