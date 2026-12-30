/**
 * Offline address verification against committed artifacts and documented
 * chain-specific constants. This module does not call RPC.
 */
import { getAddress } from "viem";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readDeploymentFile } from "@/lib/chain/deployment.server";
import {
  MAINNET_OFFICIAL_V2,
  TESTNET_PAIRFI_ADDRESSES,
  TESTNET_TRADING_CHAIN_ID,
  TESTNET_V3_VENUE,
  addressesAreChainIsolated,
  knownMainnetTradingAddresses,
} from "./chains";
import { TESTNET_ASSET_REGISTRY, TESTNET_ORACLE_ADAPTER, TESTNET_PAIRFI_QUOTE_FEEDS } from "./safety/oracles";

export type AddressVerification = {
  ok: boolean;
  details: string[];
};

export function verifyCommittedTradingAddresses(cwd = process.cwd()): AddressVerification {
  const details: string[] = [];
  let ok = true;

  if (!addressesAreChainIsolated()) {
    ok = false;
    details.push("Testnet and mainnet address books are not isolated.");
  }

  const testnet = readDeploymentFile(TESTNET_TRADING_CHAIN_ID, cwd);
  if (!testnet) {
    ok = false;
    details.push("Missing contracts/deployments/46630.json.");
  } else {
    if (Number(testnet.chainId) !== 46630) {
      ok = false;
      details.push("46630.json chainId does not match 46630.");
    }
    if (!testnet.factory || getAddress(testnet.factory) !== TESTNET_PAIRFI_ADDRESSES.factory) {
      ok = false;
      details.push("46630 factory does not match the shared testnet address book.");
    }
    if (!testnet.uniswapRouter || getAddress(testnet.uniswapRouter) !== TESTNET_PAIRFI_ADDRESSES.uniswapRouter) {
      ok = false;
      details.push("46630 mock router does not match the shared testnet address book.");
    }
    const raw = JSON.parse(readFileSync(join(cwd, "contracts", "deployments", "46630.json"), "utf8")) as {
      uniswapKind?: string;
      uniswapFactory?: string;
      oracleAdapter?: string;
      oracleKind?: string;
      assetRegistry?: string;
    };
    if (raw.uniswapKind !== "TEST_MOCK_AMM") {
      ok = false;
      details.push("46630 deployment is not marked TEST_MOCK_AMM.");
    }
    if (!raw.uniswapFactory || getAddress(raw.uniswapFactory) !== TESTNET_PAIRFI_ADDRESSES.uniswapFactory) {
      ok = false;
      details.push("46630 mock factory does not match the shared testnet address book.");
    }
    const assets = JSON.parse(readFileSync(join(cwd, "contracts", "deployments", "46630.test-assets.json"), "utf8")) as {
      symbol?: string;
      token?: string;
      feed?: string;
      oracleKind?: string;
    }[];
    const weth = assets.find((asset) => asset.symbol === "WETH")?.token;
    if (!weth || getAddress(weth) !== TESTNET_PAIRFI_ADDRESSES.weth) {
      ok = false;
      details.push("46630 test-asset WETH does not match the shared PairFi testnet address book.");
    }
    if (raw.oracleKind !== "TEST_MOCK_AGGREGATOR") {
      ok = false;
      details.push("46630 oracle adapter is not marked TEST_MOCK_AGGREGATOR.");
    }
    if (!raw.oracleAdapter || getAddress(raw.oracleAdapter) !== TESTNET_ORACLE_ADAPTER) {
      ok = false;
      details.push("46630 oracle adapter does not match the committed testnet artifact.");
    }
    if (!raw.assetRegistry || getAddress(raw.assetRegistry) !== TESTNET_ASSET_REGISTRY) {
      ok = false;
      details.push("46630 asset registry does not match the committed testnet artifact.");
    }
    for (const symbol of ["WETH", "USDG"] as const) {
      const asset = assets.find((item) => item.symbol === symbol);
      const expected = symbol === "WETH" ? TESTNET_PAIRFI_QUOTE_FEEDS.weth : TESTNET_PAIRFI_QUOTE_FEEDS.usdg;
      if (!asset?.feed || asset.oracleKind !== "TEST_MOCK" || getAddress(asset.feed) !== expected.feed) {
        ok = false;
        details.push(`46630 ${symbol} feed is missing, not marked TEST_MOCK, or does not match the committed artifact.`);
      }
    }
    if (assets.some((asset) => asset.token && getAddress(asset.token) === TESTNET_V3_VENUE.weth)) {
      ok = false;
      details.push("46630 test assets unexpectedly include V3 WETH.");
    }
    if (assets.some((asset) => asset.token && getAddress(asset.token) === TESTNET_V3_VENUE.token)) {
      ok = false;
      details.push("46630 test assets unexpectedly include V3 tUSDG.");
    }
    const artifactText = `${readFileSync(join(cwd, "contracts", "deployments", "46630.json"), "utf8")}\n${readFileSync(join(cwd, "contracts", "deployments", "46630.test-assets.json"), "utf8")}`.toLowerCase();
    for (const address of knownMainnetTradingAddresses()) {
      if (artifactText.includes(address)) {
        ok = false;
        details.push(`46630 artifacts contain official mainnet address ${address}.`);
      }
    }
  }

  const mainnet = readDeploymentFile(4663, cwd);
  if (mainnet) {
    ok = false;
    details.push("A 4663 PairFi deployment artifact exists unexpectedly. Mainnet PairFi remains undeployed.");
  } else {
    details.push("No PairFi 4663 deployment artifact is present.");
  }

  if (TESTNET_PAIRFI_ADDRESSES.uniswapRouter === MAINNET_OFFICIAL_V2.router) {
    ok = false;
    details.push("Testnet mock router collided with the official mainnet V2 router.");
  }
  if (TESTNET_V3_VENUE.router === MAINNET_OFFICIAL_V2.router) {
    ok = false;
    details.push("Documented testnet V3 router collided with the official mainnet V2 router.");
  }

  details.push("Offline address verification does not call RPC. Session read-only 46630 checks are recorded separately.");
  return { ok, details };
}
