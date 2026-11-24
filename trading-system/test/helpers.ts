import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { addressFromPrivateKey, personalSign } from "../src/adapters/wallet/signature.ts";
import { loadFlags, type ExecutionFlags } from "../src/config.ts";
import { TEST_MARKET_WETH } from "../src/domain/robinhood.ts";
import { fixturesDir } from "../src/paths.ts";
import { openTradingSystem, type TradingSystem } from "../src/system.ts";
import type { Strategy } from "../src/domain/strategy.ts";

export function tempSystem(overrides: Partial<ExecutionFlags> = {}): {
  system: TradingSystem;
  wallet: string;
  key: string;
  dir: string;
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pairfi-ts-"));
  const flags = loadFlags({
    databasePath: path.join(dir, "trading.sqlite"),
    executionMode: "paper",
    liveAutonomousEnabled: false,
    productionRouteVerified: false,
    scopedWalletDelegationVerified: false,
    discoverySource: "fixture",
    evidenceSource: "fixture",
    ...overrides,
  });
  const system = openTradingSystem(flags);
  return { system, wallet: addressFromPrivateKey(flags.paperSignerKey), key: flags.paperSignerKey, dir };
}

export function listingStrategy(notionalUsd = "100"): Strategy {
  const strategy = JSON.parse(fs.readFileSync(path.join(fixturesDir, "strategy.listing-cycle.json"), "utf8")) as Strategy;
  strategy.entry.order.notionalUsd = notionalUsd;
  return strategy;
}

export function armAgent(
  system: TradingSystem,
  wallet: string,
  key: string,
  input: {
    name?: string;
    strategy?: Strategy;
    maxNotionalUsd?: string;
    totalSpendCapUsd?: string;
    dailySpendCapUsd?: string;
    maxSlippageBps?: number;
    allowedMarkets?: string[];
    expiresAt?: string;
  } = {},
): string {
  const agent = system.engine.createAgent({
    owner: wallet,
    name: input.name ?? "test-agent",
    strategy: input.strategy ?? listingStrategy(),
  });
  const body = {
    owner: wallet,
    allowedMarkets: input.allowedMarkets ?? [TEST_MARKET_WETH],
    allowedSides: ["BUY", "SELL"],
    maxNotionalUsd: input.maxNotionalUsd ?? "1000",
    totalSpendCapUsd: input.totalSpendCapUsd ?? "5000",
    dailySpendCapUsd: input.dailySpendCapUsd ?? "5000",
    maxSlippageBps: input.maxSlippageBps ?? 100,
    expiresAt: input.expiresAt ?? new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    nonce: `nonce-${agent.id}`,
  };
  const { message } = system.engine.delegationIntent(agent.id, body);
  system.engine.grantPermission(agent.id, { ...body, signature: personalSign(message, key) });
  return agent.id;
}

export function primeEntry(system: TradingSystem): void {
  system.engine.ingestEvent({
    id: `listing-${Date.now()}-${Math.random()}`,
    kind: "verified_listing",
    pairId: TEST_MARKET_WETH,
    payload: { market: "WETH/USDG" },
    sourceLabel: "fixture:events.inbox.v1",
  });
  system.engine.ingestEvent({
    id: `kol-${Date.now()}-${Math.random()}`,
    kind: "kol_post",
    pairId: TEST_MARKET_WETH,
    payload: { handle: "pairfi_research", topic: "WETH", text: "WETH fixture note" },
    sourceLabel: "fixture:events.inbox.v1",
  });
}
