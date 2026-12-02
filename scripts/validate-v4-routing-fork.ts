/**
 * Local Robinhood 4663 Anvil fork proof for DEXOMO V4 Universal Router swaps.
 *
 * Public 4663 RPC is a read-only fork source only.
 * All writes go to local Anvil / Foundry.
 * Never broadcasts. Never uses a production private key.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FORK_BLOCK = 61_429_842;
const PUBLIC_RPC = "https://rpc.mainnet.chain.robinhood.com";
const DEFAULT_ANVIL_PORT = 8546;
const POOL_MANAGER = "0x8366a39CC670B4001A1121B8F6A443A643e40951";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CONTRACTS = join(ROOT, "contracts");

type RpcResult = { result?: unknown; error?: { message?: string } };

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
      `REFUSING to run the routing proof against ${url}. It is not a local Anvil fork. Public 4663 may be used only as --fork-url source.`,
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
    fail("Routing proof refuses --broadcast / --private-key / --unlocked.");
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
  // Historical pin 61429842 is preferred when the source is archive. Public docs RPC is not.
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
    console.log("Running local Foundry routing tests (no --broadcast).");
    const result = spawnSync(
      forge,
      ["test", "--match-path", "fork/Robinhood4663V4Routing.t.sol", "-vvv"],
      { cwd: CONTRACTS, env, encoding: "utf8", stdio: "inherit" },
    );
    if (result.status !== 0) fail("Routing fork tests failed.");
    console.log("validate:v4-routing-fork: ok");
  } finally {
    if (started && started.pid) {
      started.kill("SIGTERM");
    }
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
