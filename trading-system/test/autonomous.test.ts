import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { TEST_MARKET_WBTC, TEST_MARKET_WETH } from "../src/domain/robinhood.ts";
import { armAgent, listingStrategy, primeEntry, tempSystem } from "./helpers.ts";

const ctx = tempSystem();
after(() => ctx.system.close());

describe("autonomous trading", () => {
  it("enters on chart plus listing and KOL conditions, then exits on a confirmed wallet sale", async () => {
    const agentId = armAgent(ctx.system, ctx.wallet, ctx.key);
    const idle = await ctx.system.engine.evaluateAgent(agentId);
    assert.equal(idle.action, "hold");

    primeEntry(ctx.system);
    const entry = await ctx.system.engine.evaluateAgent(agentId);
    assert.equal(entry.order?.status, "SETTLED");
    assert.equal(entry.order?.side, "BUY");
    assert.equal(entry.order?.mode, "autonomous");
    const evidence = entry.order?.evidence as { fired: { type: string }[] };
    const fired = evidence.fired.map((item) => item.type);
    assert.ok(fired.includes("verified_listing"));
    assert.ok(fired.includes("kol_post"));
    assert.ok(fired.includes("price_threshold"));
    assert.ok(fired.includes("moving_average_breakout"));

    const again = await ctx.system.engine.evaluateAgent(agentId);
    assert.equal(again.action, "hold");
    assert.equal(ctx.system.store.listOrders({ agentId }).length, 1);

    ctx.system.engine.ingestEvent({
      kind: "confirmed_wallet_sale",
      pairId: TEST_MARKET_WETH,
      payload: { wallet: "0xabc0000000000000000000000000000000000def", side: "SELL" },
      sourceLabel: "fixture:events.inbox.v1",
    });
    const exit = await ctx.system.engine.evaluateAgent(agentId);
    assert.equal(exit.order?.side, "SELL");
    assert.equal(exit.order?.status, "SETTLED");
    assert.equal(ctx.system.store.getAgent(agentId)?.status, "completed");
    assert.equal(ctx.system.store.getOpenPosition(agentId, TEST_MARKET_WETH), null);
  });

  it("exits on a take-profit chart condition", async () => {
    const strategy = listingStrategy("40");
    strategy.exit.when.conditions = [{ type: "take_profit", percent: "5" }];
    const agentId = armAgent(ctx.system, ctx.wallet, ctx.key, { name: "take-profit", strategy });
    primeEntry(ctx.system);
    const entry = await ctx.system.engine.evaluateAgent(agentId);
    assert.equal(entry.order?.status, "SETTLED");
    const market = ctx.system.store.getMarket(TEST_MARKET_WETH);
    assert.ok(market);
    ctx.system.store.updateBook(
      market.pairId,
      market.reserveBase,
      "2700000000000",
      "2700000000",
      market.liquidityUsdMicro,
      new Date().toISOString(),
    );
    const exit = await ctx.system.engine.evaluateAgent(agentId);
    assert.equal(exit.order?.side, "SELL");
    assert.equal(exit.order?.status, "SETTLED");
    const fired = (exit.order?.evidence as { fired: { type: string }[] }).fired.map((item) => item.type);
    assert.deepEqual(fired, ["take_profit"]);
  });

  it("ignores an unverified listing", async () => {
    const isolated = tempSystem();
    try {
      const agentId = armAgent(isolated.system, isolated.wallet, isolated.key, { name: "unverified", strategy: listingStrategy("25") });
      isolated.system.engine.ingestEvent({
        kind: "verified_listing",
        pairId: TEST_MARKET_WETH,
        verified: false,
        payload: { market: "WETH/USDG" },
        sourceLabel: "fixture:events.inbox.v1",
      });
      isolated.system.engine.ingestEvent({
        kind: "kol_post",
        pairId: TEST_MARKET_WETH,
        payload: { handle: "pairfi_research", topic: "WETH", text: "WETH" },
        sourceLabel: "fixture:events.inbox.v1",
      });
      const tick = await isolated.system.engine.evaluateAgent(agentId);
      assert.equal(tick.action, "hold");
      assert.equal(isolated.system.store.listOrders({ agentId }).length, 0);
    } finally {
      isolated.system.close();
    }
  });

  it("can watch the second fixture market id", () => {
    assert.equal(ctx.system.store.getMarket(TEST_MARKET_WBTC)?.symbol, "WBTC/USDG");
  });
});
