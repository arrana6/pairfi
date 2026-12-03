import { expect, test } from "@playwright/test";

/**
 * FORK EVIDENCE. Anvil forks https://rpc.testnet.chain.robinhood.com.
 * Transactions are mined only on that local fork. They are not Robinhood testnet receipts.
 */
const ANVIL = "http://127.0.0.1:8545";
const ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const POOR = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const ARTIFACTS = "/opt/cursor/artifacts";

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const id = await rpc("eth_chainId");
  if (id !== "0xb626") throw new Error(`Anvil must fork chain 46630, got ${id}`);
});

test.beforeEach(async () => {
  await rpc("evm_setAutomine", [true]);
});

test("fork: add chain 46630, quote both ways, wrap ETH, approve, and mine both swaps", async ({ page }) => {
  await resetWeth(ACCOUNT);
  await installForkWallet(page, { account: ACCOUNT, rejectFirstSwitch: true });
  await openForkPage(page);
  await page.screenshot({ path: `${ARTIFACTS}/fork_01_disconnected.png`, fullPage: true });

  await page.getByTestId("swap-connect").click();
  await expect(page.getByTestId("swap-status")).toHaveAttribute("data-state", "info");
  await expect(page.getByTestId("swap-status")).toContainText("Wallet connected");
  const chainLog = await page.evaluate(() => window.__chainLog);
  expect(chainLog.map((entry) => entry.method)).toEqual(["wallet_switchEthereumChain", "wallet_addEthereumChain"]);
  expect(chainLog[1].params).toMatchObject({
    chainId: "0xb626",
    chainName: "Robinhood Testnet",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: ["https://rpc.testnet.chain.robinhood.com"],
    blockExplorerUrls: ["https://explorer.testnet.chain.robinhood.com"],
  });
  await page.screenshot({ path: `${ARTIFACTS}/fork_02_chain_added.png`, fullPage: true });

  await page.getByTestId("swap-amount").fill("0.0001");
  await page.getByRole("button", { name: "Get quote" }).click();
  await expect(page.getByTestId("swap-status")).toHaveAttribute("data-state", "quoted");
  await expect(page.locator("#quote")).toContainText("WETH");
  await expect(page.locator("#quote")).toContainText("tUSDG");
  await expect(page.locator("#quote")).toContainText("Expected output");
  await expect(page.locator("#quote")).toContainText("Minimum received");
  await expect(page.locator("#quote")).toContainText("Confirm wraps");
  await page.screenshot({ path: `${ARTIFACTS}/fork_03_quote_buy_wrap.png`, fullPage: true });

  const buy = page.getByTestId("swap-execute").click();
  const buyHash = await stepThroughSwap(page, ["wrap-pending", "approval-pending", "simulated", "pending"], { mineLast: true, prefix: "buy" });
  await expect(page.getByTestId("swap-status")).toHaveAttribute("data-state", "confirmed");
  await expect(page.getByTestId("swap-receipt")).toHaveAttribute("href", new RegExp(`^https://explorer.testnet.chain.robinhood.com/tx/${buyHash}$`));
  expect(await receiptStatus(buyHash)).toBe("0x1");
  await page.screenshot({ path: `${ARTIFACTS}/fork_08_buy_confirmed.png`, fullPage: true });
  await buy;

  await page.getByTestId("swap-direction").selectOption("sell");
  await page.getByTestId("swap-amount").fill("0.05");
  await page.getByRole("button", { name: "Get quote" }).click();
  await expect(page.getByTestId("swap-status")).toHaveAttribute("data-state", "quoted");
  await expect(page.locator("#quote")).toContainText("tUSDG");
  await expect(page.locator("#quote")).toContainText("WETH");
  await expect(page.locator("#quote")).toContainText("Router allowance");
  await page.screenshot({ path: `${ARTIFACTS}/fork_09_quote_sell.png`, fullPage: true });

  const sell = page.getByTestId("swap-execute").click();
  const sellHash = await stepThroughSwap(page, ["approval-pending", "simulated", "pending"], { mineLast: true, prefix: "sell" });
  await expect(page.getByTestId("swap-status")).toHaveAttribute("data-state", "confirmed");
  await expect(page.getByTestId("swap-receipt")).toHaveAttribute("href", new RegExp(`/tx/${sellHash}$`));
  expect(await receiptStatus(sellHash)).toBe("0x1");
  await expect.poll(async () => page.evaluate(() => window.__approvalTargets.map((target) => target.toLowerCase()))).toContain("0xeef96f5d57f414b2fd73505fe777af73137ec7b1");
  await page.screenshot({ path: `${ARTIFACTS}/fork_13_sell_confirmed.png`, fullPage: true });
  await sell;
  await rpc("evm_setAutomine", [true]);
});

test("fork: a wallet with only a dust of ETH is told how to get WETH", async ({ page }) => {
  await rpc("anvil_setBalance", [POOR, "0x9184e72a000"]);
  await installForkWallet(page, { account: POOR, rejectFirstSwitch: false });
  await openForkPage(page);
  await page.getByTestId("swap-connect").click();
  await page.getByTestId("swap-amount").fill("0.0001");
  await page.getByRole("button", { name: "Get quote" }).click();
  await expect(page.locator("#quote")).toContainText("Need WETH");
  await expect(page.locator("#quote")).toContainText("0x0Dd1Df4fdd55808c9D530C9599BEA5107F6b9b4e");
  await page.screenshot({ path: `${ARTIFACTS}/fork_14_need_weth.png`, fullPage: true });
  await page.getByTestId("swap-execute").click();
  await expect(page.getByTestId("swap-status")).toContainText("Deposit ETH into WETH");
  await page.screenshot({ path: `${ARTIFACTS}/fork_15_need_weth_status.png`, fullPage: true });
});

test("fork: a swap mined after its deadline shows reverted with the explorer link", async ({ page }) => {
  await installForkWallet(page, { account: ACCOUNT, rejectFirstSwitch: false });
  await openForkPage(page);
  await page.getByTestId("swap-connect").click();
  await page.getByTestId("swap-amount").fill("0.0001");
  await page.getByRole("button", { name: "Get quote" }).click();
  await expect(page.getByTestId("swap-status")).toHaveAttribute("data-state", "quoted");
  const submitted = page.getByTestId("swap-execute").click();
  const hash = await stepThroughSwap(page, ["wrap-pending", "approval-pending", "simulated", "pending"], { mineLast: false, prefix: "revert" });
  await rpc("evm_setNextBlockTimestamp", [Math.floor(Date.now() / 1000) + 600]);
  await rpc("evm_mine");
  await expect(page.getByTestId("swap-status")).toHaveAttribute("data-state", "reverted");
  await expect(page.getByTestId("swap-receipt")).toHaveAttribute("href", new RegExp(`/tx/${hash}$`));
  expect(await receiptStatus(hash)).toBe("0x0");
  await page.screenshot({ path: `${ARTIFACTS}/fork_16_reverted.png`, fullPage: true });
  await submitted;
  await rpc("evm_setAutomine", [true]);
});

async function stepThroughSwap(page, states, { mineLast = true, prefix = "swap" } = {}) {
  let hash = "";
  let index = 1;
  for (const state of states) {
    if (state === "pending") {
      await page.waitForFunction(() => document.querySelector("#status")?.dataset.state === "pending");
    } else {
      await page.waitForFunction((name) => document.querySelector("#status")?.dataset.state === name && window.__holding === true, state);
    }
    await page.screenshot({ path: `${ARTIFACTS}/fork_${prefix}_${index}_${state}.png`, fullPage: true });
    index += 1;
    if (state === "pending") {
      hash = (await page.getByTestId("swap-receipt").getAttribute("href")).split("/").pop();
      if (mineLast) {
        await rpc("evm_mine");
        await rpc("evm_setAutomine", [true]);
      }
      continue;
    }
    if (state === "simulated") await rpc("evm_setAutomine", [false]);
    await page.evaluate(() => { window.__releaseTx = true; });
    await page.waitForFunction(() => window.__holding === false);
  }
  if (mineLast) await page.waitForFunction(() => document.querySelector("#status")?.dataset.state === "confirmed");
  return hash;
}

async function openForkPage(page) {
  await page.goto("/");
  await page.evaluate(() => {
    const banner = document.createElement("p");
    banner.dataset.testid = "fork-banner";
    banner.textContent = "FORK EVIDENCE — Anvil fork of Robinhood testnet. Not a testnet transaction.";
    document.body.prepend(banner);
  });
}

async function installForkWallet(page, { account, rejectFirstSwitch }) {
  await page.addInitScript(({ account, rejectFirstSwitch }) => {
    const anvil = "http://127.0.0.1:8545";
    let chainId = "0x1";
    let unlocked = [];
    let switches = 0;
    window.__chainLog = [];
    window.__approvalTargets = [];
    window.__releaseTx = false;
    window.__holding = false;
    const listeners = {};
    async function rpc(method, params) {
      const response = await fetch(anvil, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const body = await response.json();
      if (body.error) {
        const error = new Error(body.error.message || "anvil error");
        error.code = body.error.code;
        throw error;
      }
      return body.result;
    }
    window.ethereum = {
      request: async ({ method, params }) => {
        if (method === "eth_requestAccounts") {
          unlocked = [account];
          return unlocked;
        }
        if (method === "eth_accounts") return unlocked;
        if (method === "eth_chainId") return chainId;
        if (method === "wallet_switchEthereumChain") {
          switches += 1;
          window.__chainLog.push({ method, chainId: params[0].chainId });
          if (rejectFirstSwitch && switches === 1) {
            const error = new Error("Chain not added");
            error.code = 4902;
            throw error;
          }
          chainId = params[0].chainId;
          for (const listener of listeners.chainChanged ?? []) listener(chainId);
          return null;
        }
        if (method === "wallet_addEthereumChain") {
          window.__chainLog.push({ method, params: params[0] });
          chainId = params[0].chainId;
          for (const listener of listeners.chainChanged ?? []) listener(chainId);
          return null;
        }
        if (method === "eth_sendTransaction") {
          const tx = params[0];
          if (typeof tx.data === "string" && tx.data.startsWith("0x095ea7b3")) window.__approvalTargets.push(tx.to);
          window.__holding = true;
          window.__releaseTx = false;
          await new Promise((resolve) => {
            const timer = setInterval(() => {
              if (window.__releaseTx) {
                clearInterval(timer);
                resolve();
              }
            }, 20);
          });
          window.__holding = false;
          return rpc("eth_sendTransaction", [{ ...tx, from: tx.from || account }]);
        }
        return rpc(method, params ?? []);
      },
      on(event, callback) {
        listeners[event] = listeners[event] ?? [];
        listeners[event].push(callback);
      },
      removeListener() {},
    };
  }, { account, rejectFirstSwitch });
}

async function resetWeth(account) {
  const weth = "0x0Dd1Df4fdd55808c9D530C9599BEA5107F6b9b4e";
  const data = `0x70a08231${account.slice(2).toLowerCase().padStart(64, "0")}`;
  const balance = BigInt(await rpc("eth_call", [{ to: weth, data }, "latest"]));
  if (balance > 0n) {
    await rpc("eth_sendTransaction", [{
      from: account,
      to: weth,
      data: `0x2e1a7d4d${balance.toString(16).padStart(64, "0")}`,
    }]);
  }
  await rpc("anvil_setBalance", [account, "0x21e19e0c9bab2400000"]);
}

async function rpc(method, params = []) {
  const response = await fetch(ANVIL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await response.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

async function receiptStatus(hash) {
  const receipt = await rpc("eth_getTransactionReceipt", [hash]);
  return receipt?.status ?? null;
}
