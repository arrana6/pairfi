import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { personalSign } from "../src/adapters/wallet/signature.ts";
import { TradingError } from "../src/domain/errors.ts";
import { TEST_MARKET_WETH } from "../src/domain/robinhood.ts";
import { tempSystem } from "./helpers.ts";

const ctx = tempSystem();
after(() => ctx.system.close());

describe("manual trading", () => {
  it("quotes, verifies the signature, and settles a buy then a sell on the test book", () => {
    const quote = ctx.system.engine.requestQuote({ pairId: TEST_MARKET_WETH, side: "BUY", notionalUsd: "250", slippageBps: 50 });
    assert.equal(quote.chainId, 46630);
    assert.equal(quote.side, "BUY");
    assert.ok(quote.price);
    assert.ok(quote.expectedOut);
    assert.ok(quote.fee);
    assert.equal(quote.slippageBps, 50);
    assert.ok(quote.expiresAt);
    assert.equal((quote.route as { dex: string }).dex, "Uniswap V2 (Robinhood)");
    assert.equal(quote.fixtureLabel, "discovery.robinhood-testnet.v1");

    const { message } = ctx.system.engine.intentForQuote(quote.quoteId, ctx.wallet);
    const buy = ctx.system.engine.executeSigned({
      mode: "manual",
      quoteId: quote.quoteId,
      wallet: ctx.wallet,
      signature: personalSign(message, ctx.key),
    });
    assert.equal(buy.status, "SETTLED");
    assert.match(buy.txRef ?? "", /^paper:46630:/);
    const lifecycle = ctx.system.engine.getOrder(buy.id).events.map((event) => event.status);
    assert.deepEqual(lifecycle, ["SUBMITTING", "SETTLED"]);

    const sellQuote = ctx.system.engine.requestQuote({
      pairId: TEST_MARKET_WETH,
      side: "SELL",
      amountIn: buy.amountOut ?? "0",
      slippageBps: 50,
    });
    const sellIntent = ctx.system.engine.intentForQuote(sellQuote.quoteId, ctx.wallet);
    const sell = ctx.system.engine.executeSigned({
      mode: "manual",
      quoteId: sellQuote.quoteId,
      wallet: ctx.wallet,
      signature: personalSign(sellIntent.message, ctx.key),
    });
    assert.equal(sell.status, "SETTLED");
    assert.equal(ctx.system.store.countFills(), 2);
  });

  it("rejects a signature from a different wallet before a fill", () => {
    const fills = ctx.system.store.countFills();
    const quote = ctx.system.engine.requestQuote({ pairId: TEST_MARKET_WETH, side: "BUY", notionalUsd: "10", slippageBps: 50 });
    const { message } = ctx.system.engine.intentForQuote(quote.quoteId, ctx.wallet);
    assert.throws(
      () =>
        ctx.system.engine.executeSigned({
          mode: "manual",
          quoteId: quote.quoteId,
          wallet: "0x0000000000000000000000000000000000000001",
          signature: personalSign(message, ctx.key),
        }),
      (error: unknown) => error instanceof TradingError && error.code === "SIGNATURE_MISMATCH",
    );
    assert.equal(ctx.system.store.countFills(), fills);
  });

  it("does not submit the same signed quote twice", () => {
    const quote = ctx.system.engine.requestQuote({ pairId: TEST_MARKET_WETH, side: "BUY", notionalUsd: "15", slippageBps: 50 });
    const { message } = ctx.system.engine.intentForQuote(quote.quoteId, ctx.wallet);
    const signature = personalSign(message, ctx.key);
    const first = ctx.system.engine.executeSigned({ mode: "manual", quoteId: quote.quoteId, wallet: ctx.wallet, signature });
    const second = ctx.system.engine.executeSigned({ mode: "manual", quoteId: quote.quoteId, wallet: ctx.wallet, signature });
    assert.equal(second.id, first.id);
    assert.equal(second.duplicate, true);
    assert.equal(ctx.system.store.listOrders({ mode: "manual" }).filter((order) => order.quoteId === quote.quoteId).length, 1);
  });
});
