/**
 * Local Robinhood 4663 Anvil fork proof for DEXOMO V4 swap indexing.
 *
 * Public 4663 RPC is a read-only fork source only.
 * All writes go to local Anvil / Foundry.
 * Never broadcasts. Never uses a production private key.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateV4Swap } from "@/lib/indexer/v4-swap";
import { UNISWAP_V4_ROBINHOOD_4663 } from "@/lib/chain/uniswap";

const FORK_BLOCK = 61_429_842;
const PUBLIC_RPC = "https://rpc.mainnet.chain.robinhood.com";
const DEFAULT_ANVIL_PORT = 8546;
const POOL_MANAGER = UNISWAP_V4_ROBINHOOD_4663.poolManager;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CONTRACTS = join(ROOT, "contracts");

type RpcResult = { result?: unknown; error?: { message?: string } };

type ForkReceipt = {
  kind: "BUY" | "SELL";
  poolId: string;
  pairId: string;
  txFrom: string;
  sender: string;
  amount0: string;
  amount1: string;
  feePips: number;
  base: string;
  quote: string;
  quoteDecimals: number;
  hook: string;
  locker: string;
  fee: number;
  tickSpacing: number;
};

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function foundryBin(name: "forge" | "anvil"): string {
  const home = process.env.HOME ?? "";
  const candidates = [name, join(home, ".foundry/bin", name), join(home, ".cargo/bin", name)];
  for (const p of candidates) {
    if (p === name) {
      const which = spawnSync("which", [name], { encoding: "utf8" });
      if (which.status === 0 && which.stdout.trim()) return which.stdout.trim();
      continue;
    }
    if (existsSync(p)) return p;
  }
  return fail(`${name} is not installed. Install Foundry and retry.`);
}

async function rpc(url: string, method: string, params: unknown[] = []): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`${method} HTTP ${res.status} from ${url}`);
  const body = (await res.json()) as RpcResult;
  if (body.error) throw new Error(body.error.message ?? `${method} failed`);
  return body.result;
}

async function isAnvil(url: string): Promise<boolean> {
  try {
    const version = String(await rpc(url, "web3_clientVersion")).toLowerCase();
    if (version.includes("anvil")) return true;
  } catch {
    /* try anvil_nodeInfo */
  }
  try {
    await rpc(url, "anvil_nodeInfo");
    return true;
  } catch {
    return false;
  }
}

function hexToNumber(value: unknown): number {
  if (typeof value === "string") return Number(value);
  if (typeof value === "number") return value;
  return NaN;
}

async function assertSafeForkTarget(url: string): Promise<void> {
  const anvil = await isAnvil(url);
  if (!anvil) {
    fail(
      `REFUSING to run the indexing proof against ${url}. It is not a local Anvil fork. Public 4663 may be used only as --fork-url source.`,
    );
  }
  const chainId = hexToNumber(await rpc(url, "eth_chainId"));
  if (chainId !== 4663) {
    fail(`Local Anvil chainId is ${chainId}, expected 4663 (Robinhood fork). Start Anvil with --chain-id 4663.`);
  }
  const code = String(await rpc(url, "eth_getCode", [POOL_MANAGER, "latest"]));
  if (!code || code === "0x") {
    fail("Official PoolManager has no code on the local fork. The fork source is missing Robinhood 4663 state.");
  }
}

function rejectUnsafeArgs(): void {
  const joined = process.argv.slice(2).join(" ").toLowerCase();
  if (joined.includes("--broadcast") || joined.includes("--private-key") || joined.includes("--unlocked")) {
    fail("Indexing proof refuses --broadcast / --private-key / --unlocked.");
  }
}

async function waitForAnvil(url: string, timeoutMs = 90_000): Promise<void> {
  const start = Date.now();
  let last = "";
  while (Date.now() - start < timeoutMs) {
    try {
      if (await isAnvil(url)) return;
    } catch (err) {
      last = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  fail(`Timed out waiting for local Anvil at ${url}. ${last}`);
}

async function startAnvil(source: string, port: number): Promise<ChildProcess> {
  const anvil = foundryBin("anvil");
  console.log(`Starting local Anvil fork of Robinhood 4663 at block ${FORK_BLOCK} (writes stay local).`);
  const pin = process.env.ROBINHOOD_FORK_BLOCK;
  const args = ["--fork-url", source, "--port", String(port), "--chain-id", "4663", "--silent"];
  if (pin && pin !== "0") {
    args.splice(2, 0, "--fork-block-number", pin);
    console.log(`Anvil will hold block ${pin}.`);
  } else {
    console.log("Anvil will fork latest 4663 state (public RPC is not archive for 61429842).");
  }
  const child = spawn(anvil, args, { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr?.on("data", (buf) => {
    stderr += String(buf);
  });
  child.on("exit", (code) => {
    if (code && code !== 0) {
      console.error(stderr || `Anvil exited ${code}`);
    }
  });
  try {
    await waitForAnvil(`http://127.0.0.1:${port}`);
  } catch (err) {
    child.kill("SIGTERM");
    const hint =
      /block|archive|timeout|429|rate/i.test(stderr)
        ? " The public RPC is not an archive node. Set ROBINHOOD_MAINNET_RPC to a provider that can serve block 61429842."
        : "";
    fail(`${err instanceof Error ? err.message : err}${hint}\n${stderr}`.trim());
  }
  return child;
}

function parseReceipts(output: string): ForkReceipt[] {
  const receipts: ForkReceipt[] = [];
  const seen = new Set<string>();
  const matches = output.matchAll(/PAIRFI_V4_SWAP_JSON:(\{.*?\})(?=\s|$)/gs);
  for (const match of matches) {
    const raw = match[1];
    if (seen.has(raw)) continue;
    seen.add(raw);
    try {
      receipts.push(JSON.parse(raw) as ForkReceipt);
    } catch {
      fail(`Invalid PAIRFI_V4_SWAP_JSON payload: ${raw.slice(0, 180)}`);
    }
  }
  return receipts;
}

function feedProductionIndexer(receipts: ForkReceipt[]) {
  assert.ok(receipts.length >= 3, "expected WETH BUY, WETH SELL, and at least one more receipt");
  const wallets = new Set<string>();
  for (const receipt of receipts) {
    const decision = evaluateV4Swap({
      event: {
        poolId: receipt.poolId as `0x${string}`,
        sender: receipt.sender as `0x${string}`,
        amount0: BigInt(receipt.amount0),
        amount1: BigInt(receipt.amount1),
        feePips: receipt.feePips,
      },
      pair: {
        pairId: receipt.pairId,
        baseToken: receipt.base,
        quoteAsset: receipt.quote,
        baseDecimals: 18,
        quoteDecimals: receipt.quoteDecimals,
        v4: {
          poolId: receipt.poolId,
          hook: receipt.hook,
          fee: receipt.fee,
          tickSpacing: receipt.tickSpacing,
          locker: receipt.locker,
        },
      },
      txFrom: receipt.txFrom,
    });
    if (decision.status !== "indexed") {
      fail(`${receipt.kind} ${receipt.quoteDecimals}d skipped: ${decision.reason} pool=${receipt.poolId}`);
    }
    assert.equal(decision.trade.side, receipt.kind);
    assert.equal(decision.trade.venue, "V4");
    assert.equal(decision.trade.wallet.toLowerCase(), receipt.txFrom.toLowerCase());
    assert.notEqual(decision.trade.wallet.toLowerCase(), receipt.sender.toLowerCase());
    assert.equal(decision.trade.eventSender.toLowerCase(), receipt.sender.toLowerCase());
    wallets.add(decision.trade.wallet.toLowerCase());
    console.log(
      `${receipt.kind} quoteDecimals=${receipt.quoteDecimals} poolId=${receipt.poolId} tx.from=${receipt.txFrom} sender=${receipt.sender} amount0=${receipt.amount0} amount1=${receipt.amount1} base=${decision.trade.baseAmount.toString()} quote=${decision.trade.quoteAmount.toString()}`,
    );
  }
  assert.ok(wallets.size >= 2, "multi-wallet attribution required");
  assert.ok(receipts.some((r) => r.kind === "BUY" && r.quoteDecimals === 18));
  assert.ok(receipts.some((r) => r.kind === "SELL" && r.quoteDecimals === 18));
  assert.ok(receipts.some((r) => r.quoteDecimals === 6), "USDG 6-decimal receipt required");
}

async function main() {
  rejectUnsafeArgs();
  const configured = (process.env.ROBINHOOD_MAINNET_RPC ?? "").trim();
  const configuredIsAnvil = configured ? await isAnvil(configured).catch(() => false) : false;
  const source = (
    process.env.ROBINHOOD_FORK_SOURCE?.trim() ||
    (!configuredIsAnvil ? configured : "") ||
    process.env.PAIRFI_LIVE_RPC_URL?.trim() ||
    PUBLIC_RPC
  );
  if (!source && !configuredIsAnvil) {
    fail("Fork source RPC is empty. Set ROBINHOOD_FORK_SOURCE to a read-only 4663 RPC.");
  }

  let anvilUrl = configuredIsAnvil ? configured : "";
  let started: ChildProcess | undefined;
  try {
    if (!anvilUrl) {
      if (configured && !configuredIsAnvil) {
        console.log(
          `ROBINHOOD_MAINNET_RPC is not Anvil; using it only as a read-only fork source and executing on local Anvil.`,
        );
      }
      const port = Number(process.env.PAIRFI_ANVIL_PORT ?? DEFAULT_ANVIL_PORT);
      started = await startAnvil(source, port);
      anvilUrl = `http://127.0.0.1:${port}`;
    }
    await assertSafeForkTarget(anvilUrl);

    const forge = foundryBin("forge");
    const env = {
      ...process.env,
      ROBINHOOD_MAINNET_RPC: anvilUrl,
      ROBINHOOD_FORK_BLOCK: process.env.ROBINHOOD_FORK_BLOCK ?? "0",
      FOUNDRY_PROFILE: "fork",
      PRIVATE_KEY: "",
      MNEMONIC: "",
      DEPLOYER_KEY: "",
    };
    console.log("Running local Foundry V4 swap-indexing tests (no --broadcast).");
    const result = spawnSync(
      forge,
      ["test", "--match-path", "fork/Robinhood4663V4SwapIndexing.t.sol", "-vvv"],
      { cwd: CONTRACTS, env, encoding: "utf8" },
    );
    const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
    process.stdout.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    if (result.status !== 0) fail("V4 swap-indexing fork tests failed.");
    const receipts = parseReceipts(output);
    feedProductionIndexer(receipts);
    console.log(`validate:v4-swap-indexing-fork: ok (${receipts.length} receipts)`);
  } finally {
    if (started && started.pid) {
      started.kill("SIGTERM");
    }
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
