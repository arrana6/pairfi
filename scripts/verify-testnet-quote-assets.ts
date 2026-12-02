/**
 * Read-only verification of official Robinhood Testnet (46630) Launch quote assets.
 *
 * Official tokens come only from contracts/deployments/46630.test-assets.json
 * (`officialToken: true`, currently WETH + USDG). Live state is read from
 * AssetRegistry / OracleAdapter via the same helpers as `/api/assets`.
 *
 * This script never registers, approves, deploys, or writes. It refuses every
 * chain except 46630, including mainnet 4663.
 */
import "dotenv/config";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { erc20Abi, isAddress, type Address, type PublicClient } from "viem";
import { AssetRegistryAbi, OracleAdapterAbi } from "@/lib/abis";
import { activeChain, ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID } from "@/lib/chain/config";
import { loadDeployment, loadTestAssets, requireDeploymentFile, type TestAsset } from "@/lib/chain/deployment.server";
import { appPublicClient } from "@/lib/chain/public-client.server";
import { readOnchainRegistryAssets } from "@/lib/chain/registry-assets.server";

const TESTNET = ROBINHOOD_TESTNET_CHAIN_ID;

/** Demo / catalog tickers that Launch on 46630 must not treat as official quotes. */
const FAKE_CATALOG_SYMBOLS = new Set([
  "BTC",
  "WBTC",
  "SOL",
  "GOLD",
  "XAU",
  "NVDA",
  "USDC",
  "TBTC",
  "TETH",
  "TGOLD",
  "TNVDA",
  "TUSDC",
  "TUSDG",
]);

const ORACLE_STATUSES = ["UNKNOWN", "HEALTHY", "STALE", "HALTED"] as const;

type Check = { name: string; ok: boolean; detail: string };

function pad(ok: boolean): string {
  return ok ? "PASS" : "FAIL";
}

function hasCode(code: string | undefined): boolean {
  return Boolean(code && code !== "0x");
}

async function contractHasCode(client: PublicClient, address: Address): Promise<boolean> {
  return hasCode(await client.getCode({ address }));
}

function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase();
}

function isOfficial(asset: TestAsset): boolean {
  return asset.officialToken === true;
}

function refuseUnlessTestnet(): void {
  if (process.env.REGISTER === "1") {
    throw new Error("This verifier is read-only and does not register assets. Unset REGISTER.");
  }
  const configured = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 0);
  if (configured === ROBINHOOD_CHAIN_ID) {
    throw new Error("Refusing to run on Robinhood Chain mainnet (4663). Use testnet 46630.");
  }
  if (configured !== TESTNET) {
    throw new Error(`Refusing to run on chain ${configured}. Set NEXT_PUBLIC_CHAIN_ID=46630.`);
  }
  if (activeChain.id !== TESTNET) {
    throw new Error(`activeChain.id is ${activeChain.id}, expected ${TESTNET}.`);
  }
}

function requireOfficial(assets: TestAsset[], symbol: string): TestAsset {
  const match = assets.find((asset) => isOfficial(asset) && normalizeSymbol(asset.symbol) === symbol);
  if (!match) {
    throw new Error(`Official ${symbol} is missing from contracts/deployments/${TESTNET}.test-assets.json`);
  }
  if (!isAddress(match.token)) {
    throw new Error(`Official ${symbol} token is not a valid address: ${match.token}`);
  }
  if (!isAddress(match.feed)) {
    throw new Error(`Official ${symbol} oracle feed is not a valid address: ${match.feed}`);
  }
  return match;
}

async function readErc20(client: PublicClient, token: Address) {
  const [symbol, name, decimals] = await Promise.all([
    client.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }),
    client.readContract({ address: token, abi: erc20Abi, functionName: "name" }),
    client.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }),
  ]);
  return { symbol, name, decimals };
}

async function readOracleHealth(client: PublicClient, oracleAdapter: Address, token: Address) {
  const [price, updatedAt, status, healthy] = await Promise.all([
    client.readContract({
      address: oracleAdapter,
      abi: OracleAdapterAbi,
      functionName: "getPriceUsd",
      args: [token],
    }),
    client.readContract({
      address: oracleAdapter,
      abi: OracleAdapterAbi,
      functionName: "isHealthy",
      args: [token],
    }),
  ]).then(([[price, updatedAt, status], healthy]) => [price, updatedAt, status, healthy] as const);

  return {
    price: price.toString(),
    updatedAt: new Date(Number(updatedAt) * 1000).toISOString(),
    status: ORACLE_STATUSES[Number(status)] ?? `UNKNOWN(${status})`,
    healthy,
  };
}

function printSection(title: string): void {
  console.log("");
  console.log(title);
  console.log("-".repeat(title.length));
}

async function main(): Promise<number> {
  refuseUnlessTestnet();

  const checks: Check[] = [];
  const note = (name: string, ok: boolean, detail: string) => {
    checks.push({ name, ok, detail });
  };

  const client = appPublicClient();
  const rpcChainId = await client.getChainId();
  note("RPC chain ID is 46630", rpcChainId === TESTNET, `RPC reported ${rpcChainId}`);
  if (rpcChainId === ROBINHOOD_CHAIN_ID) {
    throw new Error("RPC pointed at mainnet 4663. Refusing to continue.");
  }
  if (rpcChainId !== TESTNET) {
    throw new Error(`RPC reported chain ${rpcChainId}, expected ${TESTNET}.`);
  }

  const deploymentPath = join(process.cwd(), "contracts", "deployments", `${TESTNET}.json`);
  const testAssetsPath = join(process.cwd(), "contracts", "deployments", `${TESTNET}.test-assets.json`);
  note(`${TESTNET}.json exists`, existsSync(deploymentPath), deploymentPath);
  if (!existsSync(deploymentPath)) {
    throw new Error(`Missing ${deploymentPath}`);
  }
  requireDeploymentFile(TESTNET);

  const addresses = loadDeployment(TESTNET);
  const { assetRegistry, factory, oracleAdapter } = addresses;
  if (!assetRegistry) throw new Error("assetRegistry missing from 46630 deployment");
  if (!factory) throw new Error("factory (PairFiFactory) missing from 46630 deployment");
  if (!oracleAdapter) throw new Error("oracleAdapter missing from 46630 deployment");

  const registryCode = await contractHasCode(client, assetRegistry);
  const factoryCode = await contractHasCode(client, factory);
  const adapterCode = await contractHasCode(client, oracleAdapter);
  note("AssetRegistry address has code", registryCode, assetRegistry);
  note("PairFiFactory address has code", factoryCode, factory);

  const listed = loadTestAssets(TESTNET);
  note(
    "official token list loaded from 46630.test-assets.json",
    existsSync(testAssetsPath) && listed.some(isOfficial),
    existsSync(testAssetsPath) ? `${listed.filter(isOfficial).length} official token(s)` : `missing ${testAssetsPath}`,
  );

  const official = listed.filter(isOfficial);
  const documented = listed.filter((asset) => !isOfficial(asset));
  const officialFakes = official.filter((asset) => FAKE_CATALOG_SYMBOLS.has(normalizeSymbol(asset.symbol)));
  note(
    "official allowlist is WETH/USDG from test-assets.json (no fake catalog quotes)",
    officialFakes.length === 0 && official.every((asset) => ["WETH", "USDG"].includes(normalizeSymbol(asset.symbol))),
    officialFakes.length
      ? `official list incorrectly includes ${officialFakes.map((a) => a.symbol).join(", ")}`
      : official.map((a) => a.symbol).join(", ") || "empty",
  );

  const weth = requireOfficial(official, "WETH");
  const usdg = requireOfficial(official, "USDG");

  const registryAssets = await readOnchainRegistryAssets();
  const officialAddresses = new Set(official.map((asset) => asset.token.toLowerCase()));

  const tokenResults: Record<"WETH" | "USDG", Awaited<ReturnType<typeof verifyOfficialToken>>> = {
    WETH: await verifyOfficialToken(client, {
      row: weth,
      assetRegistry,
      oracleAdapter,
      registryAssets,
    }),
    USDG: await verifyOfficialToken(client, {
      row: usdg,
      assetRegistry,
      oracleAdapter,
      registryAssets,
    }),
  };

  for (const symbol of ["WETH", "USDG"] as const) {
    const result = tokenResults[symbol];
    note(`${symbol} address has code`, result.tokenHasCode, result.row.token);
    note(
      `${symbol} ERC-20 metadata readable`,
      result.metadata != null,
      result.metadata
        ? `${result.metadata.symbol} / ${result.metadata.name} / ${result.metadata.decimals}`
        : (result.metadataError ?? "unreadable"),
    );
    note(`${symbol} present in AssetRegistry`, result.inRegistry, result.inRegistry ? result.status ?? "listed" : "missing");
    note(`${symbol} is ACTIVE`, result.active, result.status ?? "not registered");
    note(`${symbol} configured oracle has code`, result.feedHasCode, result.row.feed);
    if (result.registryOracle && result.registryOracle !== result.row.feed.toLowerCase()) {
      note(
        `${symbol} registry oracle has code`,
        result.registryOracleHasCode === true,
        result.registryOracle,
      );
    }
    note(
      `${symbol} oracle health readable`,
      result.oracleHealth != null,
      result.oracleHealth
        ? `${result.oracleHealth.status} healthy=${result.oracleHealth.healthy} price=${result.oracleHealth.price}`
        : (result.oracleHealthError ?? "unreadable"),
    );
  }

  note("OracleAdapter address has code", adapterCode, oracleAdapter);

  const fakeInRegistry = registryAssets.filter((asset) => FAKE_CATALOG_SYMBOLS.has(normalizeSymbol(asset.symbol)));
  note(
    "live registry has no fake catalog assets (BTC, SOL, GOLD, NVDA, USDC, …)",
    fakeInRegistry.length === 0,
    fakeInRegistry.length ? fakeInRegistry.map((a) => `${a.symbol}@${a.address}`).join(", ") : "none",
  );

  const unexpectedOfficial = registryAssets.filter((asset) => {
    const symbol = normalizeSymbol(asset.symbol);
    return FAKE_CATALOG_SYMBOLS.has(symbol) || (["WETH", "USDG"].includes(symbol) && !officialAddresses.has(asset.address));
  });
  note(
    "live registry matches official test-assets quotes where practical",
    unexpectedOfficial.length === 0 && tokenResults.WETH.inRegistry && tokenResults.USDG.inRegistry,
    unexpectedOfficial.length
      ? `unexpected ${unexpectedOfficial.map((a) => a.symbol).join(", ")}`
      : `registry lists ${registryAssets.map((a) => a.symbol).join(", ") || "(empty)"}`,
  );

  printReport({
    checks,
    assetRegistry,
    factory,
    oracleAdapter,
    adapterCode,
    registryAssets,
    documented,
    tokenResults,
  });

  return checks.every((check) => check.ok) ? 0 : 1;
}

async function verifyOfficialToken(
  client: PublicClient,
  args: {
    row: TestAsset;
    assetRegistry: Address;
    oracleAdapter: Address;
    registryAssets: Awaited<ReturnType<typeof readOnchainRegistryAssets>>;
  },
) {
  const token = args.row.token;
  const listed = args.registryAssets.find((asset) => asset.address === token.toLowerCase());
  const [tokenHasCode, feedHasCode, registered, active] = await Promise.all([
    contractHasCode(client, token),
    contractHasCode(client, args.row.feed),
    client.readContract({
      address: args.assetRegistry,
      abi: AssetRegistryAbi,
      functionName: "isRegistered",
      args: [token],
    }),
    client.readContract({
      address: args.assetRegistry,
      abi: AssetRegistryAbi,
      functionName: "isActiveQuote",
      args: [token],
    }),
  ]);

  let metadata: { symbol: string; name: string; decimals: number } | undefined;
  let metadataError: string | undefined;
  try {
    metadata = await readErc20(client, token);
  } catch (err) {
    metadataError = err instanceof Error ? err.message : String(err);
  }

  const registryOracle = listed?.oracle ?? null;
  let registryOracleHasCode: boolean | null = null;
  if (registryOracle && isAddress(registryOracle)) {
    registryOracleHasCode = await contractHasCode(client, registryOracle);
  }

  let oracleHealth: Awaited<ReturnType<typeof readOracleHealth>> | undefined;
  let oracleHealthError: string | undefined;
  try {
    oracleHealth = await readOracleHealth(client, args.oracleAdapter, token);
  } catch (err) {
    oracleHealthError = err instanceof Error ? err.message : String(err);
  }

  return {
    row: args.row,
    tokenHasCode,
    feedHasCode,
    metadata,
    metadataError,
    inRegistry: Boolean(registered && listed),
    active: Boolean(active && listed?.status === "ACTIVE"),
    status: listed?.status ?? (registered ? "registered-without-allAssets-row" : null),
    registryOracle,
    registryOracleHasCode,
    oracleHealth,
    oracleHealthError,
  };
}

function printReport(args: {
  checks: Check[];
  assetRegistry: Address;
  factory: Address;
  oracleAdapter: Address;
  adapterCode: boolean;
  registryAssets: Awaited<ReturnType<typeof readOnchainRegistryAssets>>;
  documented: TestAsset[];
  tokenResults: Record<"WETH" | "USDG", Awaited<ReturnType<typeof verifyOfficialToken>>>;
}): void {
  console.log("DEXOMO testnet quote verification (read-only, chain 46630)");
  console.log("Official tokens: contracts/deployments/46630.test-assets.json (officialToken=true)");
  printSection("Checks");
  for (const check of args.checks) {
    console.log(`${pad(check.ok)}  ${check.name} — ${check.detail}`);
  }

  for (const symbol of ["WETH", "USDG"] as const) {
    const result = args.tokenResults[symbol];
    printSection(`${symbol} result`);
    console.log(`token          ${result.row.token}`);
    console.log(`code           ${result.tokenHasCode ? "yes" : "NO"}`);
    console.log(
      `metadata       ${
        result.metadata
          ? `${result.metadata.symbol} / ${result.metadata.name} / ${result.metadata.decimals}`
          : (result.metadataError ?? "unreadable")
      }`,
    );
    console.log(`registered     ${result.inRegistry ? "yes" : "NO"}`);
    console.log(`status         ${result.status ?? "missing"}`);
    console.log(`active quote   ${result.active ? "yes" : "NO"}`);
    console.log(`feed           ${result.row.feed}  code=${result.feedHasCode ? "yes" : "NO"}`);
    console.log(`registry oracle ${result.registryOracle ?? "none"}`);
    console.log(
      `oracle health  ${
        result.oracleHealth
          ? `${result.oracleHealth.status} healthy=${result.oracleHealth.healthy} price=${result.oracleHealth.price} updated=${result.oracleHealth.updatedAt}`
          : (result.oracleHealthError ?? "unreadable")
      }`,
    );
  }

  printSection("AssetRegistry result");
  console.log(`address        ${args.assetRegistry}`);
  console.log(`factory        ${args.factory}`);
  console.log(
    `listed         ${
      args.registryAssets.length
        ? args.registryAssets.map((asset) => `${asset.symbol}:${asset.status}`).join(", ")
        : "(empty)"
    }`,
  );

  printSection("Oracle result");
  console.log(`adapter        ${args.oracleAdapter}  code=${args.adapterCode ? "yes" : "NO"}`);
  for (const symbol of ["WETH", "USDG"] as const) {
    const result = args.tokenResults[symbol];
    console.log(
      `${symbol.padEnd(4)} feed      ${result.row.feed}  code=${result.feedHasCode ? "yes" : "NO"}  ${
        result.oracleHealth
          ? `${result.oracleHealth.status} healthy=${result.oracleHealth.healthy}`
          : (result.oracleHealthError ?? "unreadable")
      }`,
    );
  }

  if (args.documented.length) {
    printSection("Documented test-assets (not Launch quotes — do not assume registered)");
    for (const asset of args.documented) {
      console.log(
        `${asset.symbol} ${asset.token} — do not treat as a Launch quote / do not assume registered`,
      );
    }
  }

  const failed = args.checks.filter((check) => !check.ok);
  printSection("Overall");
  console.log(failed.length === 0 ? "PASS" : `FAIL (${failed.length} check(s))`);
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
