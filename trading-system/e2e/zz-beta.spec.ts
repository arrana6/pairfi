import { expect, test } from "@playwright/test";

const WETH = "0x46630a11e0000000000000000000000000000001";
const RULES = "Watch this market. If 15-minute volume doubles and the price stays below my cap, buy up to 10 test USDG. Sell half at my take-profit level and exit the rest if my stop triggers. Cap 2600, take profit 5%, stop 8%.";

test("beta chat researches, prepares a copilot order, and starts an agent from approved rules", async ({ page }) => {
  await page.goto("/beta");
  await expect(page.getByTestId("beta-mainnet")).toHaveText("Mainnet disabled");
  await expect(page.getByTestId("beta-llm")).toContainText("Deterministic fallback");
  await page.getByTestId("beta-market").selectOption(WETH);
  const listed = await fetch("http://127.0.0.1:4781/v1/markets").then((response) => response.json());
  const book = listed.markets.find((market: { symbol: string; priceUsd: string }) => market.symbol === "WETH/USDG");
  await page.getByTestId("chat-input").fill("What is the WETH/USDG price?");
  await page.getByTestId("chat-send").click();
  await expect(page.getByTestId("chat-assistant").last()).toContainText(String(book.priceUsd));
  await expect(page.getByTestId("source").first()).toContainText("discovery.robinhood-testnet.v1");
  await page.screenshot({ path: "/opt/cursor/artifacts/beta_market_answer.png", fullPage: true });

  await page.getByTestId("mode-copilot").click();
  await page.getByTestId("chat-input").fill("Prepare a buy of 25 USDG of WETH/USDG");
  await page.getByTestId("chat-send").click();
  await expect(page.getByTestId("proposal-price")).not.toHaveText("");
  await expect(page.getByTestId("submit-proposal")).toBeDisabled();
  await page.getByTestId("sign-proposal").click();
  await expect(page.getByTestId("proposal-intent")).toContainText("PairFi Trading Intent");
  await page.getByTestId("submit-proposal").click();
  await expect(page.getByTestId("proposal-result")).toContainText("SETTLED");
  await page.screenshot({ path: "/opt/cursor/artifacts/beta_copilot_signed.png", fullPage: true });

  await page.getByTestId("mode-agents").click();
  await page.getByTestId("beta-market").selectOption(WETH);
  await page.getByTestId("chat-input").fill(RULES);
  await page.getByTestId("chat-send").click();
  await expect(page.getByTestId("stage")).toContainText("10 USDG");
  await expect(page.getByTestId("stage")).toContainText("15-minute volume");
  await page.screenshot({ path: "/opt/cursor/artifacts/beta_rules.png", fullPage: true });
  await expect(page.getByTestId("approve-agent")).toBeDisabled();
  await page.getByTestId("review-rules").check();
  await page.getByTestId("approve-agent").click();
  await expect(page.getByTestId("chat-assistant").last()).toContainText("Paper agent");
  await page.screenshot({ path: "/opt/cursor/artifacts/beta_agent_approved.png", fullPage: true });
  const agentLine = await page.getByTestId("chat-assistant").last().innerText();
  const agentId = agentLine.match(/agt_[0-9a-f-]+/i)?.[0];
  expect(agentId).toBeTruthy();

  await page.close();
  const replay = await fetch("http://127.0.0.1:4781/v1/demo/replay", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pairId: WETH, tick: { priceUsd: "2400", volume15mUsd: "250000", volumePrev15mUsd: "100000" } }),
  });
  expect(replay.ok).toBe(true);
  await waitForOrder(agentId!, "BUY", "SETTLED");

  const reopened = await page.context().browser()!.newPage({ viewport: { width: 1440, height: 900 } });
  await reopened.goto("http://127.0.0.1:4781/beta");
  await expect(reopened.getByTestId("beta-market").locator("option")).toHaveCount(2);
  await reopened.getByTestId("beta-market").selectOption(WETH);
  await reopened.getByTestId("chat-input").fill("Why did you buy?");
  await reopened.getByTestId("chat-send").click();
  await expect(reopened.getByTestId("chat-assistant").last()).toContainText("SETTLED");
  await expect(reopened.getByTestId("chat-assistant").last()).toContainText("15m volume");
  await reopened.screenshot({ path: "/opt/cursor/artifacts/beta_why_buy.png", fullPage: true });
  await reopened.close();
});

test("swap page shows the verified WETH/tUSDG route", async ({ page }) => {
  const response = await page.goto("/swap/");
  expect(response?.ok()).toBe(true);
  await expect(page.getByTestId("swap-token")).toHaveValue(/0xEef96f5d57F414b2fD73505fE777Af73137Ec7b1/i);
  await expect(page.getByTestId("swap-fee")).toHaveValue("500");
  await expect(page.locator("h1")).toHaveText("Swap");
  await page.screenshot({ path: "/opt/cursor/artifacts/swap_page.png", fullPage: true });
});

async function waitForOrder(agentId: string, side: string, status: string): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < 20_000) {
    await fetch("http://127.0.0.1:4781/v1/worker/tick", { method: "POST" });
    const response = await fetch(`http://127.0.0.1:4781/v1/agents/${agentId}`);
    const body = await response.json();
    if (body.orders?.some((order: { side: string; status: string }) => order.side === side && order.status === status)) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`timed out waiting for ${side} ${status}`);
}
