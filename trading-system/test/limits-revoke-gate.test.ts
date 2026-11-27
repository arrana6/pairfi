import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { personalSign } from "../src/adapters/wallet/signature.ts";
import { TradingError } from "../src/domain/errors.ts";
import { TEST_MARKET_WBTC, TEST_MARKET_WETH } from "../src/domain/robinhood.ts";
import { armAgent, listingStrategy, primeEntry, tempSystem } from "./helpers.ts";

describe("limits, revocation, and the live gate", () => {
  it("skips a fired signal when the per-order notional cap fails and does not submit", async () => {
    const ctx = tempSystem();
    try {
      const agentId = armAgent(ctx.system, ctx.wallet, ctx.key, { maxNotionalUsd: "10", totalSpendCapUsd: "10", dailySpendCapUsd: "10" });
      primeEntry(ctx.system);
      const before = ctx.system.venue.submissions;
      const tick = await ctx.system.engine.evaluateAgent(agentId);
      assert.equal(tick.action, "skipped");
      assert.equal(tick.reason, "MAX_NOTIONAL_EXCEEDED");
      assert.equal(tick.order?.status, "SKIPPED");
      assert.match(tick.order?.skipReason ?? "", /MAX_NOTIONAL_EXCEEDED/);
      assert.equal(tick.order?.txRef, null);
      assert.equal(ctx.system.venue.submissions, before);
      const audit = ctx.system.engine.listAudit({ action: "order.skipped" });
      assert.equal(audit.length, 1);
      assert.equal((audit[0].detail as { beforeSubmission: boolean }).beforeSubmission, true);
      const again = await ctx.system.engine.evaluateAgent(agentId);
      assert.equal(again.action, "duplicate");
      assert.equal(ctx.system.store.listOrders({ agentId }).length, 1);
    } finally {
      ctx.system.close();
    }
  });

  it("skips a disallowed market and an excessive slippage setting", async () => {
    const ctx = tempSystem();
    try {
      const wrongMarket = listingStrategy("20");
      wrongMarket.watch.markets = [TEST_MARKET_WBTC];
      wrongMarket.entry.when = {
        op: "all",
        conditions: [
          { type: "price_threshold", op: "gte", priceUsd: "2000" },
          { type: "verified_listing" },
        ],
      };
      const marketAgent = armAgent(ctx.system, ctx.wallet, ctx.key, {
        name: "wrong-market",
        strategy: wrongMarket,
        allowedMarkets: [TEST_MARKET_WETH],
      });
      ctx.system.engine.ingestEvent({ kind: "verified_listing", pairId: TEST_MARKET_WBTC, payload: { market: "WBTC/USDG" }, sourceLabel: "fixture:events.inbox.v1" });
      ctx.system.engine.ingestEvent({
        kind: "kol_post",
        pairId: TEST_MARKET_WBTC,
        payload: { handle: "pairfi_research", topic: "WETH", text: "WETH mention on the other book" },
        sourceLabel: "fixture:events.inbox.v1",
      });
      const skipped = await ctx.system.engine.evaluateAgent(marketAgent);
      assert.equal(skipped.reason, "MARKET_NOT_ALLOWED");
      assert.equal(ctx.system.venue.submissions, 0);

      const wide = listingStrategy("20");
      wide.entry.order.slippageBps = 250;
      const slipAgent = armAgent(ctx.system, ctx.wallet, ctx.key, { name: "wide-slip", strategy: wide, maxSlippageBps: 50 });
      primeEntry(ctx.system);
      const slip = await ctx.system.engine.evaluateAgent(slipAgent);
      assert.equal(slip.reason, "SLIPPAGE_EXCEEDED");
      assert.equal(slip.order?.status, "SKIPPED");
    } finally {
      ctx.system.close();
    }
  });

  it("blocks a revoked delegation before submission", async () => {
    const ctx = tempSystem();
    try {
      const agentId = armAgent(ctx.system, ctx.wallet, ctx.key, { name: "revoked" });
      const intent = ctx.system.engine.revocationIntent(agentId, ctx.wallet, "revoke-1");
      ctx.system.engine.revokePermission(agentId, {
        owner: ctx.wallet,
        nonce: "revoke-1",
        signature: personalSign(intent.message, ctx.key),
      });
      primeEntry(ctx.system);
      const before = ctx.system.venue.submissions;
      const tick = await ctx.system.engine.evaluateAgent(agentId);
      assert.equal(tick.action, "blocked");
      assert.equal(tick.reason, "PERMISSION_REVOKED");
      assert.equal(tick.order?.status, "BLOCKED");
      assert.equal(tick.order?.txRef, null);
      assert.equal(ctx.system.venue.submissions, before);
      const actions = ctx.system.engine.listAudit({ entityId: agentId }).map((row) => row.action);
      assert.ok(actions.includes("permission.revoked"));
      const orderAudit = ctx.system.engine.listAudit({ entityId: tick.order?.id });
      assert.equal(orderAudit[0]?.action, "order.blocked");
      assert.equal((orderAudit[0]?.detail as { beforeSubmission: boolean }).beforeSubmission, true);
    } finally {
      ctx.system.close();
    }
  });

  it("rejects live autonomous execution while readiness flags are off", async () => {
    const ctx = tempSystem();
    try {
      const agentId = armAgent(ctx.system, ctx.wallet, ctx.key, { name: "live" });
      const orders = ctx.system.store.countOrders();
      const fills = ctx.system.store.countFills();
      await assert.rejects(
        () => ctx.system.engine.attemptLiveAutonomous(agentId),
        (error: unknown) => {
          if (!(error instanceof TradingError)) return false;
          const unmet = (error.details?.unmet as string[]) ?? [];
          return error.code === "LIVE_AUTONOMOUS_GATE_CLOSED" && unmet.length === 4;
        },
      );
      assert.equal(ctx.system.store.countOrders(), orders);
      assert.equal(ctx.system.store.countFills(), fills);
      assert.equal(ctx.system.engine.listAudit({ action: "live_gate.rejected" }).length, 1);
    } finally {
      ctx.system.close();
    }
  });

  it("does not paper-fill when the live flags are forced open", async () => {
    const ctx = tempSystem({
      executionMode: "live",
      liveAutonomousEnabled: true,
      productionRouteVerified: true,
      scopedWalletDelegationVerified: true,
    });
    try {
      const agentId = armAgent(ctx.system, ctx.wallet, ctx.key, { name: "open-gate" });
      await assert.rejects(
        () => ctx.system.engine.attemptLiveAutonomous(agentId),
        (error: unknown) => error instanceof TradingError && error.code === "DELEGATION_NOT_ONCHAIN",
      );
      assert.equal(ctx.system.venue.submissions, 0);
      assert.equal(ctx.system.store.countFills(), 0);
    } finally {
      ctx.system.close();
    }
  });
});
