import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PaperVenue } from "../src/adapters/venue/paper.ts";
import type { FillReceipt, SubmitRequest } from "../src/adapters/venue/types.ts";
import { personalSign } from "../src/adapters/wallet/signature.ts";
import { TEST_MARKET_WETH } from "../src/domain/robinhood.ts";
import { TradingError } from "../src/domain/errors.ts";
import { TradingEngine } from "../src/engine/trading-engine.ts";
import { startServer } from "../src/http/server.ts";
import { armAgent, primeEntry, tempSystem } from "./helpers.ts";

describe("paper terminal controls", () => {
  it("blocks a paused agent before submission and allows a resume to settle", async () => {
    const ctx = tempSystem();
    try {
      const agentId = armAgent(ctx.system, ctx.wallet, ctx.key, { name: "paused" });
      ctx.system.engine.pauseAgent(agentId, ctx.wallet);
      primeEntry(ctx.system);
      const before = ctx.system.venue.submissions;
      const blocked = await ctx.system.engine.evaluateAgent(agentId);
      assert.equal(blocked.action, "blocked");
      assert.equal(blocked.reason, "AGENT_PAUSED");
      assert.equal(blocked.order?.status, "BLOCKED");
      assert.match(blocked.order?.skipReason ?? "", /AGENT_PAUSED/);
      assert.equal(blocked.order?.txRef, null);
      assert.equal(ctx.system.venue.submissions, before);
      assert.equal(ctx.system.store.countFills(), 0);
      const detail = ctx.system.engine.agentDetail(agentId);
      assert.equal(detail.agent.status, "paused");
      assert.ok(detail.evaluations.some((row) => row.decision === "blocked" && (row.reason ?? "").includes("AGENT_PAUSED")));

      ctx.system.engine.resumeAgent(agentId, ctx.wallet);
      const settled = await ctx.system.engine.evaluateAgent(agentId);
      assert.equal(settled.order?.status, "SETTLED");
      assert.equal(ctx.system.venue.submissions, before + 1);
      const history = ctx.system.engine.agentDetail(agentId);
      assert.ok(history.evaluations.some((row) => row.decision === "entry" && row.orderId === settled.order?.id));
    } finally {
      ctx.system.close();
    }
  });

  it("halts an in-flight submitting order when pause lands before the venue", async () => {
    const ctx = tempSystem();
    try {
      const venue = new RefuseVenue(ctx.system.store);
      const engine = new TradingEngine(ctx.system.store, ctx.system.discovery, ctx.system.evidence, venue, ctx.system.flags);
      const agentId = armAgent(ctx.system, ctx.wallet, ctx.key, { name: "inflight" });
      primeEntry(ctx.system);
      await assert.rejects(() => engine.evaluateAgent(agentId), /submit refused/);
      assert.equal(ctx.system.store.listOrders({ agentId })[0]?.status, "SUBMITTING");
      assert.equal(ctx.system.store.countFills(), 0);
      engine.pauseAgent(agentId, ctx.wallet);
      const halted = ctx.system.store.listOrders({ agentId }).find((order) => (order.skipReason ?? "").includes("AGENT_PAUSED"));
      assert.equal(halted?.status, "BLOCKED");
      assert.equal(halted?.txRef, null);
      const again = await engine.evaluateAgent(agentId);
      assert.equal(again.reason, "AGENT_PAUSED");
      assert.equal(venue.calls, 1);
      assert.equal(ctx.system.store.countFills(), 0);
    } finally {
      ctx.system.close();
    }
  });

  it("requires a reviewed fresh quote after expiry and does not execute the old one", async () => {
    const ctx = tempSystem();
    try {
      const quote = ctx.system.engine.requestQuote({ pairId: TEST_MARKET_WETH, side: "BUY", amountIn: "100", slippageBps: 50 });
      ctx.system.engine.expireQuoteForDemo(quote.quoteId);
      const expiredIntent = ctx.system.engine.intentForQuote(quote.quoteId, ctx.wallet).message;
      assert.throws(
        () =>
          ctx.system.engine.executeSigned({
            mode: "manual",
            quoteId: quote.quoteId,
            wallet: ctx.wallet,
            signature: personalSign(expiredIntent, ctx.key),
          }),
        (error: unknown) => error instanceof TradingError && error.code === "QUOTE_EXPIRED",
      );
      const fresh = ctx.system.engine.refreshQuote(quote.quoteId);
      assert.notEqual(fresh.quoteId, quote.quoteId);
      assert.equal(ctx.system.engine.describeQuote(fresh.quoteId).expired, false);
      const message = ctx.system.engine.intentForQuote(fresh.quoteId, ctx.wallet).message;
      const order = ctx.system.engine.executeSigned({
        mode: "manual",
        quoteId: fresh.quoteId,
        wallet: ctx.wallet,
        signature: personalSign(message, ctx.key),
      });
      assert.equal(order.status, "SETTLED");
      assert.match(order.txRef ?? "", /^paper:46630:/);
    } finally {
      ctx.system.close();
    }
  });

  it("refreshes a copilot proposal quote without settling it", async () => {
    const ctx = tempSystem();
    try {
      const proposal = await ctx.system.engine.propose({ pairId: TEST_MARKET_WETH, side: "BUY", notionalUsd: "80", slippageBps: 40 });
      assert.equal(proposal.autoExecute, false);
      assert.equal(proposal.status, "PROPOSED");
      assert.match(proposal.rationale, /WETH\/USDG/);
      assert.equal(proposal.evidence.fixtureLabel, "evidence.engine.pending.v1");
      ctx.system.engine.expireQuoteForDemo(proposal.quote.quoteId);
      const refreshed = ctx.system.engine.refreshProposal(proposal.proposalId);
      assert.equal(refreshed.status, "PROPOSED");
      assert.equal(refreshed.autoExecute, false);
      assert.notEqual(refreshed.quote.quoteId, proposal.quote.quoteId);
      assert.equal(ctx.system.store.countFills(), 0);
      const message = ctx.system.engine.intentForQuote(refreshed.quote.quoteId, ctx.wallet).message;
      const order = ctx.system.engine.executeSigned({
        mode: "copilot",
        quoteId: refreshed.quote.quoteId,
        wallet: ctx.wallet,
        signature: personalSign(message, ctx.key),
        proposalId: proposal.proposalId,
      });
      assert.equal(order.status, "SETTLED");
      assert.equal(order.proposalId, proposal.proposalId);
    } finally {
      ctx.system.close();
    }
  });

  it("replays labeled fixture events and market ticks without submitting an order", async () => {
    const ctx = tempSystem();
    try {
      const before = ctx.system.store.getMarket(TEST_MARKET_WETH);
      const replay = ctx.system.engine.replayDemo({
        pairId: TEST_MARKET_WETH,
        event: { kind: "verified_listing", payload: { market: "WETH/USDG" } },
        tick: { priceUsd: "2700", change24hPercent: "6.5" },
      });
      assert.equal(replay.demo, true);
      assert.equal(replay.event?.sourceLabel, "fixture:events.inbox.v1");
      assert.equal(replay.event?.verified, true);
      assert.equal(replay.tick?.priceUsd, "2700");
      assert.equal(replay.tick?.fixtureLabel, "discovery.robinhood-testnet.v1");
      const market = ctx.system.store.getMarket(TEST_MARKET_WETH);
      assert.notEqual(market?.priceUsdMicro, before?.priceUsdMicro);
      assert.equal(ctx.system.store.countFills(), 0);
      const discovered = await ctx.system.discovery.getMarket(TEST_MARKET_WETH);
      assert.equal(discovered?.priceUsd, "2700");
    } finally {
      ctx.system.close();
    }
  });

  it("signs only in paper mode and serves the terminal", async () => {
    const ctx = tempSystem();
    const server = await startServer(ctx.system, "127.0.0.1", 0);
    try {
      const signed = ctx.system.engine.paperSign("PairFi Trading Intent\nside:BUY");
      assert.equal(signed.address, ctx.wallet);
      assert.equal(signed.paper, true);
      assert.match(signed.signature, /^0x[0-9a-f]{130}$/);
      const page = await fetch(`${server.url}/`);
      const html = await page.text();
      assert.equal(page.status, 200);
      assert.match(html, /Trading terminal/);
      assert.match(html, /app\.js/);
      const health = await fetch(`${server.url}/health`);
      assert.equal((await health.json()).terminal, true);
    } finally {
      await server.close();
      ctx.system.close();
    }

    const live = tempSystem({ executionMode: "live" });
    try {
      assert.throws(() => live.system.engine.paperSign("nope"), (error: unknown) => error instanceof TradingError && error.code === "PAPER_SIGNER_DISABLED");
    } finally {
      live.system.close();
    }
  });
});

class RefuseVenue extends PaperVenue {
  calls = 0;

  override submit(_request: SubmitRequest): FillReceipt {
    this.calls += 1;
    throw new Error("submit refused");
  }
}
