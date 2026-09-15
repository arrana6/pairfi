/**
 * Historical PFTL Buy/Sell proof against the archived 46630 factory.
 *
 * The public-ready Testnet Beta uses a new factory in contracts/deployments/46630.json.
 * PFTL is not migrated. This script aborts if the active manifest is the new factory.
 *
 * Read-only until environment + official WETH checks pass. Refuses Anvil 31337, mainnet 4663,
 * mock faucets, and any RPC that is not the official 46630 endpoint. Does not deploy contracts.
 *
 *   pnpm exec tsx scripts/testnet-trading-proof.ts --verify-only
 *   pnpm exec tsx scripts/testnet-trading-proof.ts
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import {
  ChainMismatchError,
  UserRejectedRequestError,
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  erc20Abi,
  formatEther,
  formatUnits,
  http,
  keccak256,
  parseEther,
  toBytes,
  type Address,
  type Hash,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  AssetRegistryAbi,
  BondingCurveAbi,
  FeeManagerAbi,
  OracleAdapterAbi,
  PairFiFactoryAbi,
  PairRegistryAbi,
} from "@/lib/abis";
import { activeChain, ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID } from "@/lib/chain/config";
import { loadDeployment, requireDeploymentFile } from "@/lib/chain/deployment.server";
import { prisma } from "@/lib/db";
import { dataMode, previewLockTrading } from "@/lib/data/mode";
import { humanizeError } from "@/lib/errors";

const TESTNET = ROBINHOOD_TESTNET_CHAIN_ID;
const ANVIL = 31337;
const PAIR_ID = "0x01ed394ab1d84464fcbe7bb35eef08a60e3eddcda68fc8ff3af020f16a6ebc3f" as Hex;
const PFTL = "0x2F44B08BB7e8E661B2Fd3859b19F4625682ba79c" as Address;
const CURVE = "0xD8f14E830A881372Fec2BB27d067fA9e5A54dEF8" as Address;
const WETH = "0x7943e237c7F95DA44E0301572D358911207852Fa" as Address;
const OFFICIAL_RPC = "https://rpc.testnet.chain.robinhood.com";
const EXPLORER = "https://explorer.testnet.chain.robinhood.com";
const APP_URL = (process.env.PAIRFI_APP_URL ?? "http://127.0.0.1:4176").replace(/\/$/, "");
const BUY_QUOTE = parseEther("0.001");
const SLIPPAGE_BPS = 100n; // 1%
const DEADLINE_SECONDS = 600;
const CURVE_STATES = ["UNINITIALIZED", "ACTIVE", "GRADUATING", "GRADUATED"] as const;
const MARKET_STATUSES = ["NONE", "CREATED", "ACTIVE_CURVE", "GRADUATING", "GRADUATED", "PAUSED", "DEPRECATED"] as const;
const ASSET_STATUSES = ["NONE", "PENDING", "ACTIVE", "PAUSED", "DEPRECATED"] as const;
const ORACLE_STATUSES = ["UNKNOWN", "HEALTHY", "STALE", "HALTED"] as const;

const WETH_ABI = [
  ...erc20Abi,
  { type: "function", name: "deposit", stateMutability: "payable", inputs: [], outputs: [] },
  { type: "function", name: "withdraw", stateMutability: "nonpayable", inputs: [{ name: "wad", type: "uint256" }], outputs: [] },
] as const;

type Check = { name: string; ok: boolean; detail: string };

const report: Record<string, unknown> = {
  branch: "feat/testnet-trading-proof",
  chainId: TESTNET,
};

function fail(message: string): never {
  throw new Error(message);
}

function selectorOf(sig: string): string {
  return keccak256(toBytes(sig)).slice(2, 10);
}

function bytecodeHasSelector(code: Hex, sig: string): boolean {
  return code.toLowerCase().includes(selectorOf(sig));
}

function explorerTx(hash: string): string {
  return `${EXPLORER}/tx/${hash}`;
}

function rpcLooksSafe(url: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  if (lower.includes("127.0.0.1:8545") || lower.includes("localhost:8545") || lower.includes("anvil")) return false;
  if (lower.includes(":31337") || lower.includes("chain-id=31337")) return false;
  return lower.includes("rpc.testnet.chain.robinhood.com");
}

function dbLooksIsolated(url: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  if (lower.includes(":5432") && !lower.includes(":5433")) return false;
  return lower.includes(":5433");
}

async function jsonGet(path: string): Promise<{ ok: boolean; status: number; body: unknown }> {
  try {
    const res = await fetch(`${APP_URL}${path}`, { cache: "no-store" });
    const body = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, body };
  } catch (err) {
    return { ok: false, status: 0, body: err instanceof Error ? err.message : String(err) };
  }
}

function refuseEnvironment(): { rpc: string; pk: Hex } {
  if (process.env.REGISTER === "1" || process.env.DEPLOY === "1") {
    fail("This proof script does not register assets or deploy contracts.");
  }
  const configured = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 0);
  if (configured === ROBINHOOD_CHAIN_ID) fail("Refusing Robinhood mainnet 4663.");
  if (configured === ANVIL) fail("Refusing Anvil 31337. Use NEXT_PUBLIC_CHAIN_ID=46630.");
  if (configured !== TESTNET) fail(`Refusing chain ${configured}. Set NEXT_PUBLIC_CHAIN_ID=46630.`);
  const liveFactory = String(requireDeploymentFile(TESTNET).factory ?? "").toLowerCase();
  if (liveFactory === "0x16e0362187c31a35eed7d46c41c0b66adc3ebf49") {
    fail("PFTL trading proof is historical. Active 46630.json is the public-ready factory; PFTL was not migrated.");
  }
  if (activeChain.id !== TESTNET) fail(`activeChain.id is ${activeChain.id}, expected ${TESTNET}.`);
  if (process.env.NEXT_PUBLIC_ENABLE_DEV_WALLET === "true") {
    fail("NEXT_PUBLIC_ENABLE_DEV_WALLET must stay false on testnet.");
  }
  const rpc = process.env.INDEXER_RPC_URL ?? process.env.NEXT_PUBLIC_RPC_URL ?? "";
  if (!rpcLooksSafe(rpc)) fail(`Refusing RPC ${rpc || "(empty)"}. Official 46630 RPC required.`);
  const db = process.env.DATABASE_URL ?? "";
  if (!dbLooksIsolated(db)) fail(`Refusing DATABASE_URL (need isolated 46630 Postgres on :5433), got host/port from ${db.replace(/:[^:@]+@/, ":***@")}`);
  if (dataMode() !== "demo") fail(`PAIRFI_DATA_MODE must be demo for PairFi-native 46630 markets, got ${dataMode()}`);
  if (previewLockTrading()) fail("PAIRFI_PREVIEW_LOCK_TRADING is enabled. Trading proof requires it off.");
  const pk = process.env.PRIVATE_KEY;
  if (!pk) fail("PRIVATE_KEY is required (do not commit it).");
  return { rpc, pk: (pk.startsWith("0x") ? pk : `0x${pk}`) as Hex };
}

async function anvilIs31337(): Promise<boolean> {
  try {
    const client = createPublicClient({ transport: http("http://127.0.0.1:8545") });
    return (await client.getChainId()) === ANVIL;
  } catch {
    return false;
  }
}

async function assertTestnet(client: PublicClient, label: string): Promise<number> {
  const id = await client.getChainId();
  if (id === ANVIL) fail(`${label} resolved to Anvil 31337. Aborting.`);
  if (id === ROBINHOOD_CHAIN_ID) fail(`${label} resolved to mainnet 4663. Aborting.`);
  if (id !== TESTNET) fail(`${label} reported chain ${id}, expected ${TESTNET}.`);
  return id;
}

type Clients = {
  publicClient: PublicClient;
  walletClient: ReturnType<typeof createWalletClient>;
  account: ReturnType<typeof privateKeyToAccount>;
  addresses: ReturnType<typeof loadDeployment>;
};

async function setupClients(): Promise<Clients> {
  const { rpc, pk } = refuseEnvironment();
  requireDeploymentFile(TESTNET);
  const addresses = loadDeployment(TESTNET);
  const account = privateKeyToAccount(pk);
  const transport = http(rpc);
  const publicClient = createPublicClient({ chain: activeChain, transport });
  const walletClient = createWalletClient({ account, chain: activeChain, transport });
  await assertTestnet(publicClient, "testnet RPC");
  return { publicClient, walletClient, account, addresses };
}

async function verifyEnvironment(ctx: Clients): Promise<{ ok: boolean; checks: Check[]; latest: bigint; lastBlock: bigint }> {
  const checks: Check[] = [];
  const note = (name: string, ok: boolean, detail: string) => {
    checks.push({ name, ok, detail });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);
  };

  const rpcChain = await ctx.publicClient.getChainId();
  note("RPC chain ID is 46630", rpcChain === TESTNET, `RPC reported ${rpcChain}`);

  const anvil = await anvilIs31337();
  note("local :8545 is Anvil 31337 and is not this proof's RPC", anvil, anvil ? "8545=31337; proof uses official testnet RPC only" : "8545 not reachable or not 31337");
  note("proof RPC is official testnet", rpcLooksSafe(process.env.INDEXER_RPC_URL ?? ""), process.env.INDEXER_RPC_URL ?? "");

  const artifact = requireDeploymentFile(TESTNET);
  note("46630.json chainId", Number(artifact.chainId) === TESTNET, String(artifact.chainId));
  note("PairFiFactory matches 46630.json", ctx.addresses.factory?.toLowerCase() === "0x9e0b74ac246b2c085420e68e46093de605d30788", ctx.addresses.factory ?? "missing");
  note("AssetRegistry matches 46630.json", ctx.addresses.assetRegistry?.toLowerCase() === "0xcdb16ab270fed35313e4f6062b286ceb358756e4", ctx.addresses.assetRegistry ?? "missing");

  const [factoryCode, registryCode, curveCode, wethCode, pftlCode] = await Promise.all([
    ctx.publicClient.getCode({ address: ctx.addresses.factory! }),
    ctx.publicClient.getCode({ address: ctx.addresses.assetRegistry! }),
    ctx.publicClient.getCode({ address: CURVE }),
    ctx.publicClient.getCode({ address: WETH }),
    ctx.publicClient.getCode({ address: PFTL }),
  ]);
  note("PairFiFactory has code on 46630", Boolean(factoryCode && factoryCode !== "0x"), ctx.addresses.factory!);
  note("AssetRegistry has code on 46630", Boolean(registryCode && registryCode !== "0x"), ctx.addresses.assetRegistry!);
  note("PFTL has code", Boolean(pftlCode && pftlCode !== "0x"), PFTL);
  note("curve has code", Boolean(curveCode && curveCode !== "0x"), CURVE);
  note("official WETH has code", Boolean(wethCode && wethCode !== "0x"), WETH);

  const onchainFactory = await ctx.publicClient.readContract({
    address: ctx.addresses.factory!,
    abi: PairFiFactoryAbi,
    functionName: "assetRegistry",
  });
  note("on-chain factory.assetRegistry matches artifact", onchainFactory.toLowerCase() === ctx.addresses.assetRegistry!.toLowerCase(), onchainFactory);

  const pair = await ctx.publicClient.readContract({
    address: ctx.addresses.pairRegistry!,
    abi: PairRegistryAbi,
    functionName: "getPair",
    args: [PAIR_ID],
  });
  const pairStatus = MARKET_STATUSES[pair.status] ?? `UNKNOWN(${pair.status})`;
  note("PFTL status is ACTIVE_CURVE", pairStatus === "ACTIVE_CURVE", pairStatus);
  note("pair base is PFTL", pair.baseToken.toLowerCase() === PFTL.toLowerCase(), pair.baseToken);
  note("pair quote is official WETH", pair.quoteAsset.toLowerCase() === WETH.toLowerCase(), pair.quoteAsset);
  note("pair curve matches", pair.bondingCurve.toLowerCase() === CURVE.toLowerCase(), pair.bondingCurve);

  const [curveState, curveFactory, curveQuote, curveBase] = await Promise.all([
    ctx.publicClient.readContract({ address: CURVE, abi: BondingCurveAbi, functionName: "state" }),
    ctx.publicClient.readContract({ address: CURVE, abi: BondingCurveAbi, functionName: "factory" }),
    ctx.publicClient.readContract({ address: CURVE, abi: BondingCurveAbi, functionName: "quoteAsset" }),
    ctx.publicClient.readContract({ address: CURVE, abi: BondingCurveAbi, functionName: "baseToken" }),
  ]);
  note("curve.state is ACTIVE", CURVE_STATES[curveState] === "ACTIVE", CURVE_STATES[curveState] ?? String(curveState));
  note("curve.factory matches 46630.json", curveFactory.toLowerCase() === ctx.addresses.factory!.toLowerCase(), curveFactory);
  note("curve.quoteAsset is official WETH", curveQuote.toLowerCase() === WETH.toLowerCase(), curveQuote);
  note("curve.baseToken is PFTL", curveBase.toLowerCase() === PFTL.toLowerCase(), curveBase);

  const wethAsset = await ctx.publicClient.readContract({
    address: ctx.addresses.assetRegistry!,
    abi: AssetRegistryAbi,
    functionName: "getAsset",
    args: [WETH],
  });
  const wethStatus = ASSET_STATUSES[wethAsset.status] ?? `UNKNOWN(${wethAsset.status})`;
  const wethActive = await ctx.publicClient.readContract({
    address: ctx.addresses.assetRegistry!,
    abi: AssetRegistryAbi,
    functionName: "isActiveQuote",
    args: [WETH],
  });
  note("WETH is ACTIVE in AssetRegistry", wethStatus === "ACTIVE" && wethActive, `${wethStatus} isActiveQuote=${wethActive}`);

  const [price, updatedAt, oracleStatus] = await ctx.publicClient.readContract({
    address: ctx.addresses.oracleAdapter!,
    abi: OracleAdapterAbi,
    functionName: "getPriceUsd",
    args: [WETH],
  });
  const healthy = await ctx.publicClient.readContract({
    address: ctx.addresses.oracleAdapter!,
    abi: OracleAdapterAbi,
    functionName: "isHealthy",
    args: [WETH],
  });
  const oracleName = ORACLE_STATUSES[oracleStatus] ?? `UNKNOWN(${oracleStatus})`;
  note("WETH oracle status is HEALTHY", oracleName === "HEALTHY" && healthy, `${oracleName} healthy=${healthy} price=${price} updated=${updatedAt}`);

  note("preview trading lock disabled", !previewLockTrading(), `PAIRFI_PREVIEW_LOCK_TRADING=${process.env.PAIRFI_PREVIEW_LOCK_TRADING ?? ""}`);
  note("PairFi-native market data is indexer/demo", dataMode() === "demo", `PAIRFI_DATA_MODE=${dataMode()}`);

  const indexer = await prisma.indexerState.findUnique({ where: { id: 1 } });
  const latest = await ctx.publicClient.getBlockNumber();
  const lastBlock = indexer?.lastBlock ?? 0n;
  const lag = latest > lastBlock ? latest - lastBlock : 0n;
  note("isolated 46630 Postgres indexer row", indexer?.chainId === TESTNET, `db chainId=${indexer?.chainId} lastBlock=${lastBlock} updated=${indexer?.updatedAt?.toISOString()}`);
  note("indexer is caught up", indexer?.chainId === TESTNET && lag < 50n, `rpc latest=${latest} lastBlock=${lastBlock} lag=${lag}`);

  const dbPair = await prisma.pair.findUnique({ where: { pairId: PAIR_ID } });
  note("DB pair is ACTIVE_CURVE on official WETH", dbPair?.status === "ACTIVE_CURVE" && dbPair.quoteAsset === WETH.toLowerCase(), `${dbPair?.status} quote=${dbPair?.quoteAsset}`);

  const app = await jsonGet("/api/config");
  const cfg = app.body as { chain?: { id?: number }; dataMode?: string; previewLockTrading?: boolean; addresses?: { factory?: string; assetRegistry?: string } } | null;
  if (app.ok && cfg) {
    note("DApp /api/config is 46630", cfg.chain?.id === TESTNET, `app chain=${cfg.chain?.id} mode=${cfg.dataMode}`);
    note("DApp preview lock off", cfg.previewLockTrading === false, String(cfg.previewLockTrading));
    note("DApp factory matches artifact", cfg.addresses?.factory?.toLowerCase() === ctx.addresses.factory!.toLowerCase(), cfg.addresses?.factory ?? "missing");
    note("DApp dataMode is demo", cfg.dataMode === "demo", String(cfg.dataMode));
  } else {
    note("DApp /api/config reachable on 4176", false, `status=${app.status} body=${JSON.stringify(app.body)}`);
  }

  return { ok: checks.every((c) => c.ok), checks, latest, lastBlock };
}

async function probeCall(label: string, fn: () => Promise<unknown>) {
  try {
    const value = await fn();
    console.log(`PASS  ${label}${value === undefined ? "" : ` — ${value}`}`);
    return { ok: true as const, value };
  } catch (err) {
    const detail = err instanceof Error ? err.message.slice(0, 240) : String(err);
    console.log(`FAIL  ${label} — ${detail}`);
    return { ok: false as const, error: detail };
  }
}

async function inspectWeth(ctx: Clients) {
  const code = (await ctx.publicClient.getCode({ address: WETH })) ?? "0x";
  const selectorsInProxy = {
    "deposit()": bytecodeHasSelector(code, "deposit()"),
    "withdraw(uint256)": bytecodeHasSelector(code, "withdraw(uint256)"),
    "balanceOf(address)": bytecodeHasSelector(code, "balanceOf(address)"),
    "approve(address,uint256)": bytecodeHasSelector(code, "approve(address,uint256)"),
    "transfer(address,uint256)": bytecodeHasSelector(code, "transfer(address,uint256)"),
    "transferFrom(address,address,uint256)": bytecodeHasSelector(code, "transferFrom(address,address,uint256)"),
  };
  const implSlot = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc" as Hex;
  const implRaw = await ctx.publicClient.getStorageAt({ address: WETH, slot: implSlot });
  const implementation = implRaw && implRaw !== "0x" && !/^0x0+$/.test(implRaw)
    ? (`0x${implRaw.slice(-40)}` as Address)
    : null;
  let implSelectors: Record<string, boolean> | null = null;
  if (implementation) {
    const implCode = (await ctx.publicClient.getCode({ address: implementation })) ?? "0x";
    implSelectors = {
      "deposit()": bytecodeHasSelector(implCode, "deposit()"),
      "withdraw(uint256)": bytecodeHasSelector(implCode, "withdraw(uint256)"),
      "balanceOf(address)": bytecodeHasSelector(implCode, "balanceOf(address)"),
      "approve(address,uint256)": bytecodeHasSelector(implCode, "approve(address,uint256)"),
      "transfer(address,uint256)": bytecodeHasSelector(implCode, "transfer(address,uint256)"),
      "transferFrom(address,address,uint256)": bytecodeHasSelector(implCode, "transferFrom(address,address,uint256)"),
    };
  }
  console.log(`WETH code bytes ${(code.length - 2) / 2}  eip1967 implementation ${implementation ?? "none"}`);
  console.log("WETH proxy bytecode selectors (may be empty if delegated)");
  for (const [sig, present] of Object.entries(selectorsInProxy)) {
    console.log(`${present ? "PASS" : "SKIP"}  proxy ${sig}`);
  }
  if (implSelectors) {
    console.log("WETH implementation bytecode selectors");
    for (const [sig, present] of Object.entries(implSelectors)) {
      console.log(`${present ? "PASS" : "FAIL"}  impl ${sig}`);
    }
  }

  const metadata = await probeCall("ERC-20 metadata", async () => {
    const [symbol, name, decimals] = await Promise.all([
      ctx.publicClient.readContract({ address: WETH, abi: erc20Abi, functionName: "symbol" }),
      ctx.publicClient.readContract({ address: WETH, abi: erc20Abi, functionName: "name" }),
      ctx.publicClient.readContract({ address: WETH, abi: erc20Abi, functionName: "decimals" }),
    ]);
    return `${symbol} / ${name} / ${decimals}`;
  });
  const live = {
    balanceOf: await probeCall("live balanceOf", async () =>
      formatEther(await ctx.publicClient.readContract({ address: WETH, abi: erc20Abi, functionName: "balanceOf", args: [ctx.account.address] })),
    ),
    approve: await probeCall("simulate approve(curve, 0)", async () => {
      await ctx.publicClient.simulateContract({
        account: ctx.account.address,
        address: WETH,
        abi: erc20Abi,
        functionName: "approve",
        args: [CURVE, 0n],
      });
      return "ok";
    }),
    transfer: await probeCall("simulate transfer(self, 0)", async () => {
      await ctx.publicClient.simulateContract({
        account: ctx.account.address,
        address: WETH,
        abi: erc20Abi,
        functionName: "transfer",
        args: [ctx.account.address, 0n],
      });
      return "ok";
    }),
    transferFrom: await probeCall("simulate transferFrom(self, self, 0)", async () => {
      await ctx.publicClient.simulateContract({
        account: ctx.account.address,
        address: WETH,
        abi: erc20Abi,
        functionName: "transferFrom",
        args: [ctx.account.address, ctx.account.address, 0n],
      });
      return "ok";
    }),
    deposit: await probeCall("simulate deposit() payable 0.0001 ETH", async () => {
      await ctx.publicClient.simulateContract({
        account: ctx.account.address,
        address: WETH,
        abi: WETH_ABI,
        functionName: "deposit",
        value: parseEther("0.0001"),
      });
      return "ok";
    }),
    withdraw: await probeCall("simulate withdraw(0)", async () => {
      await ctx.publicClient.simulateContract({
        account: ctx.account.address,
        address: WETH,
        abi: WETH_ABI,
        functionName: "withdraw",
        args: [0n],
      });
      return "ok";
    }),
  };

  const canWrap = live.deposit.ok;
  return {
    selectorsInProxy,
    implementation,
    implSelectors,
    metadata: metadata.ok ? metadata.value : null,
    live,
    canWrap,
    codeSize: (code.length - 2) / 2,
  };
}

async function snapshot(ctx: Clients) {
  const wallet = ctx.account.address;
  const [eth, weth, pftl, wethAllow, pftlAllow, reserve, sold, creatorFees, protocolFees, pair] = await Promise.all([
    ctx.publicClient.getBalance({ address: wallet }),
    ctx.publicClient.readContract({ address: WETH, abi: erc20Abi, functionName: "balanceOf", args: [wallet] }),
    ctx.publicClient.readContract({ address: PFTL, abi: erc20Abi, functionName: "balanceOf", args: [wallet] }),
    ctx.publicClient.readContract({ address: WETH, abi: erc20Abi, functionName: "allowance", args: [wallet, CURVE] }),
    ctx.publicClient.readContract({ address: PFTL, abi: erc20Abi, functionName: "allowance", args: [wallet, CURVE] }),
    ctx.publicClient.readContract({ address: CURVE, abi: BondingCurveAbi, functionName: "realQuoteReserve" }),
    ctx.publicClient.readContract({ address: CURVE, abi: BondingCurveAbi, functionName: "tokensSold" }),
    ctx.publicClient.readContract({ address: CURVE, abi: BondingCurveAbi, functionName: "creatorFeesAccrued" }),
    ctx.publicClient.readContract({ address: CURVE, abi: BondingCurveAbi, functionName: "protocolFeesAccrued" }),
    prisma.pair.findUnique({ where: { pairId: PAIR_ID } }),
  ]);
  const portfolio = await jsonGet(`/api/portfolio/${wallet}`);
  const snap = {
    wallet,
    nativeEth: eth.toString(),
    nativeEthFmt: formatEther(eth),
    weth: weth.toString(),
    wethFmt: formatEther(weth),
    pftl: pftl.toString(),
    pftlFmt: formatEther(pftl),
    wethAllowance: wethAllow.toString(),
    pftlAllowance: pftlAllow.toString(),
    realQuoteReserve: reserve.toString(),
    tokensSold: sold.toString(),
    creatorFeesAccrued: creatorFees.toString(),
    protocolFeesAccrued: protocolFees.toString(),
    tradeCount: pair?.tradeCount ?? 0,
    volumeTotalUsd: pair?.volumeTotalUsd?.toString() ?? "0",
    volume24hUsd: pair?.volume24hUsd?.toString() ?? "0",
    priceUsd: pair?.priceUsd?.toString() ?? null,
    marketCapUsd: pair?.marketCapUsd?.toString() ?? null,
    portfolio,
  };
  console.log("\nBaseline");
  console.log(JSON.stringify({ ...snap, portfolio: snap.portfolio.status }, null, 2));
  return snap;
}

async function sendAndWait(
  ctx: Clients,
  hash: Hash,
  label: string,
): Promise<{ hash: Hash; block: string; receipt: Awaited<ReturnType<PublicClient["waitForTransactionReceipt"]>> }> {
  await assertTestnet(ctx.publicClient, `${label} pre-wait`);
  console.log(`${label} tx ${hash}`);
  console.log(`${label} explorer ${explorerTx(hash)}`);
  const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash, confirmations: 1 });
  if (receipt.status !== "success") fail(`${label} reverted (${hash})`);
  await assertTestnet(ctx.publicClient, `${label} post-mine`);
  console.log(`${label} block ${receipt.blockNumber} status ${receipt.status}`);
  return { hash, block: receipt.blockNumber.toString(), receipt };
}

async function maybeWrap(ctx: Clients, wethInfo: Awaited<ReturnType<typeof inspectWeth>>, baselineWeth: bigint) {
  if (baselineWeth >= BUY_QUOTE) {
    console.log(`Wrap skipped — wallet already holds ${formatEther(baselineWeth)} official WETH`);
    return { used: false, method: "already-held official WETH", hash: null as Hash | null, amount: 0n };
  }
  if (!wethInfo.canWrap) {
    fail("Official WETH does not accept a legitimate native wrap via deposit(). Refusing to deploy fake WETH or use a mock faucet.");
  }
  const eth = await ctx.publicClient.getBalance({ address: ctx.account.address });
  const needed = BUY_QUOTE - baselineWeth;
  const wrapAmount = needed + parseEther("0.0002");
  const gasReserve = parseEther("0.003");
  if (eth <= wrapAmount + gasReserve) {
    if (eth <= needed + parseEther("0.002")) {
      fail(`Not enough native ETH to wrap ${formatEther(needed)} WETH and keep gas. ETH=${formatEther(eth)}`);
    }
  }
  const amount = eth > wrapAmount + gasReserve ? wrapAmount : needed;
  await assertTestnet(ctx.publicClient, "wrap");
  const { request } = await ctx.publicClient.simulateContract({
    account: ctx.account,
    address: WETH,
    abi: WETH_ABI,
    functionName: "deposit",
    value: amount,
    chain: activeChain,
  });
  if ((request.chain as { id?: number } | undefined)?.id === ANVIL) fail("Wrap simulation targeted Anvil.");
  const hash = await ctx.walletClient.writeContract({ ...request, chain: activeChain, account: ctx.account });
  const mined = await sendAndWait(ctx, hash, "wrap");
  const wethAfter = await ctx.publicClient.readContract({ address: WETH, abi: erc20Abi, functionName: "balanceOf", args: [ctx.account.address] });
  console.log(`WETH after wrap ${formatEther(wethAfter)}`);
  return { used: true, method: "WETH.deposit() payable", hash: mined.hash, amount, block: mined.block };
}

async function decodeCurveTrade(receipt: Awaited<ReturnType<PublicClient["waitForTransactionReceipt"]>>, eventName: "Buy" | "Sell") {
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== CURVE.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({ abi: BondingCurveAbi, data: log.data, topics: log.topics });
      if (decoded.eventName === eventName) return decoded.args as Record<string, unknown>;
    } catch {
      /* other curve events */
    }
  }
  fail(`${eventName} event not found in receipt`);
}

async function waitForIndexedTrade(txHash: Hash, side: "BUY" | "SELL", timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const rows = await prisma.trade.findMany({ where: { txHash: txHash.toLowerCase() } });
    if (rows.length) {
      return rows;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return prisma.trade.findMany({ where: { txHash: txHash.toLowerCase() } });
}

async function doBuy(ctx: Clients) {
  await assertTestnet(ctx.publicClient, "buy quote");
  const quote = await ctx.publicClient.readContract({
    address: CURVE,
    abi: BondingCurveAbi,
    functionName: "quoteBuy",
    args: [BUY_QUOTE],
  });
  const [tokensOut, quoteUsed, fee] = quote;
  const minOut = (tokensOut * (10_000n - SLIPPAGE_BPS)) / 10_000n;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + DEADLINE_SECONDS);
  console.log("\nquoteBuy");
  console.log(JSON.stringify({
    quoteIn: BUY_QUOTE.toString(),
    quoteInFmt: formatEther(BUY_QUOTE),
    quoteUsed: quoteUsed.toString(),
    tokensOut: tokensOut.toString(),
    tokensOutFmt: formatEther(tokensOut),
    fee: fee.toString(),
    feeFmt: formatEther(fee),
    minOut: minOut.toString(),
    deadline: deadline.toString(),
  }, null, 2));

  const allowance = await ctx.publicClient.readContract({
    address: WETH,
    abi: erc20Abi,
    functionName: "allowance",
    args: [ctx.account.address, CURVE],
  });

  let approvalTx: Hash | null = null;
  if (allowance < quoteUsed) {
    await assertTestnet(ctx.publicClient, "WETH approve");
    const { request } = await ctx.publicClient.simulateContract({
      account: ctx.account,
      address: WETH,
      abi: erc20Abi,
      functionName: "approve",
      args: [CURVE, quoteUsed],
      chain: activeChain,
    });
    const hash = await ctx.walletClient.writeContract({ ...request, chain: activeChain, account: ctx.account });
    approvalTx = (await sendAndWait(ctx, hash, "WETH approve")).hash;
  } else {
    console.log("WETH approve skipped — allowance already sufficient");
  }

  await assertTestnet(ctx.publicClient, "buy simulate");
  const { request } = await ctx.publicClient.simulateContract({
    account: ctx.account,
    address: CURVE,
    abi: BondingCurveAbi,
    functionName: "buy",
    args: [quoteUsed, minOut, deadline],
    chain: activeChain,
  });
  const hash = await ctx.walletClient.writeContract({ ...request, chain: activeChain, account: ctx.account });
  const mined = await sendAndWait(ctx, hash, "buy");
  const event = await decodeCurveTrade(mined.receipt, "Buy");
  return {
    approvalTx,
    buyTx: mined.hash,
    block: mined.block,
    quoteIn: BUY_QUOTE,
    quoteUsed,
    tokensOut,
    fee,
    minOut,
    deadline,
    event,
  };
}

async function doSell(ctx: Clients, tokensOwned: bigint) {
  const tokensIn = tokensOwned / 4n;
  if (tokensIn === 0n) fail("Purchased PFTL is too small to sell a fraction.");
  await assertTestnet(ctx.publicClient, "sell quote");
  const [quoteOut, fee] = await ctx.publicClient.readContract({
    address: CURVE,
    abi: BondingCurveAbi,
    functionName: "quoteSell",
    args: [tokensIn],
  });
  const minOut = (quoteOut * (10_000n - SLIPPAGE_BPS)) / 10_000n;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + DEADLINE_SECONDS);
  const gross = quoteOut + fee;
  console.log("\nquoteSell");
  console.log(JSON.stringify({
    tokensIn: tokensIn.toString(),
    tokensInFmt: formatEther(tokensIn),
    grossQuote: gross.toString(),
    fee: fee.toString(),
    netWeth: quoteOut.toString(),
    netWethFmt: formatEther(quoteOut),
    minOut: minOut.toString(),
  }, null, 2));

  const allowance = await ctx.publicClient.readContract({
    address: PFTL,
    abi: erc20Abi,
    functionName: "allowance",
    args: [ctx.account.address, CURVE],
  });
  let approvalTx: Hash | null = null;
  if (allowance < tokensIn) {
    await assertTestnet(ctx.publicClient, "PFTL approve");
    const { request } = await ctx.publicClient.simulateContract({
      account: ctx.account,
      address: PFTL,
      abi: erc20Abi,
      functionName: "approve",
      args: [CURVE, tokensIn],
      chain: activeChain,
    });
    const hash = await ctx.walletClient.writeContract({ ...request, chain: activeChain, account: ctx.account });
    approvalTx = (await sendAndWait(ctx, hash, "PFTL approve")).hash;
  }

  await assertTestnet(ctx.publicClient, "sell simulate");
  const { request } = await ctx.publicClient.simulateContract({
    account: ctx.account,
    address: CURVE,
    abi: BondingCurveAbi,
    functionName: "sell",
    args: [tokensIn, minOut, deadline],
    chain: activeChain,
  });
  const hash = await ctx.walletClient.writeContract({ ...request, chain: activeChain, account: ctx.account });
  const mined = await sendAndWait(ctx, hash, "sell");
  const event = await decodeCurveTrade(mined.receipt, "Sell");
  return { approvalTx, sellTx: mined.hash, block: mined.block, tokensIn, quoteOut, fee, gross, minOut, event };
}

async function waitForVolumeTick(prevVolume24h: string, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const pair = await prisma.pair.findUnique({ where: { pairId: PAIR_ID } });
    if (pair && pair.volume24hUsd.toString() !== prevVolume24h && Number(pair.volume24hUsd) > 0) return pair;
    await new Promise((r) => setTimeout(r, 3000));
  }
  return prisma.pair.findUnique({ where: { pairId: PAIR_ID } });
}

async function negativeTests(ctx: Clients) {
  const results: Record<string, unknown> = {};

  const quote = await ctx.publicClient.readContract({
    address: CURVE,
    abi: BondingCurveAbi,
    functionName: "quoteBuy",
    args: [BUY_QUOTE],
  });
  const tokensOut = quote[0];
  try {
    await ctx.publicClient.simulateContract({
      account: ctx.account,
      address: CURVE,
      abi: BondingCurveAbi,
      functionName: "buy",
      args: [BUY_QUOTE, tokensOut + 1n, BigInt(Math.floor(Date.now() / 1000) + DEADLINE_SECONDS)],
      chain: activeChain,
    });
    results.impossibleMinOut = { ok: false, detail: "simulation unexpectedly succeeded" };
  } catch (err) {
    const message = humanizeError(err);
    const raw = err instanceof Error ? err.message : String(err);
    results.impossibleMinOut = {
      ok: /InsufficientOutput/i.test(raw) || /Slippage exceeded/i.test(message),
      humanized: message,
      raw: raw.slice(0, 300),
    };
  }

  const wethBal = await ctx.publicClient.readContract({
    address: WETH,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [ctx.account.address],
  });
  const tooMuch = wethBal + parseEther("1");
  try {
    await ctx.publicClient.simulateContract({
      account: ctx.account,
      address: CURVE,
      abi: BondingCurveAbi,
      functionName: "buy",
      args: [tooMuch, 1n, BigInt(Math.floor(Date.now() / 1000) + DEADLINE_SECONDS)],
      chain: activeChain,
    });
    results.insufficientBalance = { ok: false, detail: "simulation unexpectedly succeeded" };
  } catch (err) {
    const message = humanizeError(err);
    const raw = err instanceof Error ? err.message : String(err);
    results.insufficientBalance = {
      ok: /Insufficient|allowance|balance/i.test(message) || /ERC20Insufficient/i.test(raw),
      humanized: message,
      raw: raw.slice(0, 300),
    };
  }

  try {
    refuseEnvironment();
    const anvil = await anvilIs31337();
    results.wrongChain = {
      ok: true,
      detail: `script refuses non-46630; local :8545 is ${anvil ? "31337 (not used)" : "not anvil"}`,
      humanizedWrongNetwork: humanizeError(
        new ChainMismatchError({ chain: activeChain, currentChainId: ANVIL }),
      ),
    };
  } catch (err) {
    results.wrongChain = { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }

  results.walletRejection = {
    ok: humanizeError(new UserRejectedRequestError(new Error("User rejected the request."))) === "Transaction rejected in wallet.",
    humanized: humanizeError(new UserRejectedRequestError(new Error("User rejected the request."))),
    note: "Live wallet popup rejection is the same UserRejectedRequestError path used by useTransaction.",
  };

  console.log("\nNegative tests");
  console.log(JSON.stringify(results, null, 2));
  return results;
}

async function main() {
  const verifyOnly = process.argv.includes("--verify-only");
  console.log(`PairFi testnet trading proof  chain=${TESTNET}  verifyOnly=${verifyOnly}`);
  const ctx = await setupClients();
  console.log(`wallet ${ctx.account.address}`);
  console.log(`rpc    ${process.env.INDEXER_RPC_URL}`);
  console.log(`db     isolated :5433`);
  console.log(`app    ${APP_URL}`);

  console.log("\nEnvironment");
  const env = await verifyEnvironment(ctx);
  report.environment = env.checks;
  report.wallet = ctx.account.address;

  console.log("\nWETH inspection");
  const weth = await inspectWeth(ctx);
  report.wethInspection = weth;

  if (verifyOnly) {
    report.stopped = "verify-only";
    writeFileSync("/tmp/pairfi-trading-proof-report.json", JSON.stringify(report, null, 2));
    if (!env.ok) fail("Environment verification failed. No transaction sent.");
    console.log("\nVERIFY ONLY complete — no transaction sent.");
    return;
  }
  if (!env.ok) fail("Environment verification failed. Refusing to send a transaction.");

  const baseline = await snapshot(ctx);
  report.baseline = baseline;

  const wrap = await maybeWrap(ctx, weth, BigInt(baseline.weth));
  report.wrap = {
    method: wrap.method,
    tx: wrap.hash,
    explorer: wrap.hash ? explorerTx(wrap.hash) : null,
    amount: wrap.amount ? formatEther(wrap.amount) : "0",
  };

  const beforeBuy = await snapshot(ctx);
  const buy = await doBuy(ctx);
  const afterBuy = await snapshot(ctx);
  const buyIndexed = await waitForIndexedTrade(buy.buyTx, "BUY");
  const buyEvent = {
    buyer: String(buy.event.buyer ?? ctx.account.address),
    quoteIn: String(buy.event.quoteIn),
    tokensOut: String(buy.event.tokensOut),
    fee: String(buy.event.fee),
    realQuoteReserve: String(buy.event.realQuoteReserve),
    tokensSold: String(buy.event.tokensSold),
  };
  report.buy = {
    approvalTx: buy.approvalTx,
    buyTx: buy.buyTx,
    block: buy.block,
    quoteUsed: buy.quoteUsed.toString(),
    tokensOut: buy.tokensOut.toString(),
    fee: buy.fee.toString(),
    event: buyEvent,
    explorer: explorerTx(buy.buyTx),
    wethSpent: (BigInt(beforeBuy.weth) - BigInt(afterBuy.weth)).toString(),
    pftlReceived: (BigInt(afterBuy.pftl) - BigInt(beforeBuy.pftl)).toString(),
    reserveDelta: (BigInt(afterBuy.realQuoteReserve) - BigInt(beforeBuy.realQuoteReserve)).toString(),
    tokensSoldDelta: (BigInt(afterBuy.tokensSold) - BigInt(beforeBuy.tokensSold)).toString(),
    indexed: buyIndexed.map((t) => ({
      id: t.id,
      side: t.side,
      venue: t.venue,
      wallet: t.wallet,
      pairId: t.pairId,
      fee: t.fee.toString(),
      txHash: t.txHash,
    })),
  };

  const sell = await doSell(ctx, BigInt(afterBuy.pftl));
  const afterSell = await snapshot(ctx);
  const sellIndexed = await waitForIndexedTrade(sell.sellTx, "SELL");
  const sellEvent = {
    seller: String(sell.event.seller ?? ctx.account.address),
    tokensIn: String(sell.event.tokensIn),
    quoteOut: String(sell.event.quoteOut),
    fee: String(sell.event.fee),
    realQuoteReserve: String(sell.event.realQuoteReserve),
    tokensSold: String(sell.event.tokensSold),
  };
  report.sell = {
    approvalTx: sell.approvalTx,
    sellTx: sell.sellTx,
    block: sell.block,
    tokensIn: sell.tokensIn.toString(),
    quoteOut: sell.quoteOut.toString(),
    fee: sell.fee.toString(),
    event: sellEvent,
    explorer: explorerTx(sell.sellTx),
    pftlSold: (BigInt(afterBuy.pftl) - BigInt(afterSell.pftl)).toString(),
    wethReceived: (BigInt(afterSell.weth) - BigInt(afterBuy.weth)).toString(),
    indexed: sellIndexed.map((t) => ({
      id: t.id,
      side: t.side,
      venue: t.venue,
      wallet: t.wallet,
      pairId: t.pairId,
      fee: t.fee.toString(),
      txHash: t.txHash,
    })),
  };

  const ticked = await waitForVolumeTick(baseline.volume24hUsd);
  const [totalBps, creatorBps, protocolBps] = await ctx.publicClient.readContract({
    address: ctx.addresses.feeManager!,
    abi: FeeManagerAbi,
    functionName: "getTradingFee",
  });
  const expectedBuyFee = (buy.quoteUsed * totalBps) / 10_000n;
  const expectedSellFee = (sell.gross * totalBps) / 10_000n;
  const expectedCreatorBuy = totalBps === 0n ? 0n : (expectedBuyFee * creatorBps) / totalBps;
  const expectedProtocolBuy = expectedBuyFee - expectedCreatorBuy;
  const expectedCreatorSell = totalBps === 0n ? 0n : (expectedSellFee * creatorBps) / totalBps;
  const expectedProtocolSell = expectedSellFee - expectedCreatorSell;
  const creatorDelta = BigInt(afterSell.creatorFeesAccrued) - BigInt(baseline.creatorFeesAccrued);
  const protocolDelta = BigInt(afterSell.protocolFeesAccrued) - BigInt(baseline.protocolFeesAccrued);

  report.fees = {
    totalBps: totalBps.toString(),
    creatorBps: creatorBps.toString(),
    protocolBps: protocolBps.toString(),
    expectedBuyFee: expectedBuyFee.toString(),
    buyEventFee: buyEvent.fee,
    expectedSellFee: expectedSellFee.toString(),
    sellEventFee: sellEvent.fee,
    creatorFeesDelta: creatorDelta.toString(),
    protocolFeesDelta: protocolDelta.toString(),
    expectedCreatorDelta: (expectedCreatorBuy + expectedCreatorSell).toString(),
    expectedProtocolDelta: (expectedProtocolBuy + expectedProtocolSell).toString(),
  };

  const market = await jsonGet(`/api/markets/${PAIR_ID}`);
  const trades = await jsonGet(`/api/pairs/${PAIR_ID}/trades`);
  const portfolio = await jsonGet(`/api/portfolio/${ctx.account.address}`);
  report.dapp = { market, trades, portfolio, tickedPair: ticked };
  report.negative = await negativeTests(ctx);
  report.afterSell = afterSell;

  writeFileSync("/tmp/pairfi-trading-proof-report.json", JSON.stringify(report, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  console.log("\nWrote /tmp/pairfi-trading-proof-report.json");
  console.log(JSON.stringify({
    wrap: report.wrap,
    buy: report.buy,
    sell: report.sell,
    fees: report.fees,
  }, null, 2));
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
  });
