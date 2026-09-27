/**
 * Deterministic weighted-average pair position accounting.
 */
import assert from "node:assert/strict";
import { parseUnits } from "viem";
import {
  computePairPosition,
  isMaterialMismatch,
  presentPairPosition,
  type PairTradeInput,
} from "@/lib/position-accounting";

const PAIR_WETH = "0xaaa";
const PAIR_USDG = "0xbbb";

function weth(n: string) {
  return parseUnits(n, 18);
}
function usdg(n: string) {
  return parseUnits(n, 6);
}
function tok(n: string) {
  return parseUnits(n, 18);
}

function buy(pairId: string, base: bigint, quote: bigint, valueUsd?: string, extra?: Partial<PairTradeInput>): PairTradeInput {
  return { pairId, side: "BUY", baseAmountRaw: base, quoteAmountRaw: quote, valueUsd: valueUsd ?? null, ...extra };
}
function sell(pairId: string, base: bigint, quote: bigint, valueUsd?: string, extra?: Partial<PairTradeInput>): PairTradeInput {
  return { pairId, side: "SELL", baseAmountRaw: base, quoteAmountRaw: quote, valueUsd: valueUsd ?? null, ...extra };
}

function testSingleBuy() {
  const acc = computePairPosition([buy(PAIR_WETH, tok("100"), weth("1"), "3200")], PAIR_WETH);
  assert.equal(acc.quantityRaw, tok("100"));
  assert.equal(acc.costBasisQuoteRaw, weth("1"));
  assert.equal(acc.sellCount, 0);
  assert.equal(acc.buyCount, 1);
  const view = presentPairPosition({
    accounting: acc,
    onChainBalanceRaw: tok("100"),
    priceQuote: "0.01",
    priceUsd: "32",
    quoteDecimals: 18,
  });
  assert.equal(view.hasRealizedPnl, false);
  assert.equal(view.realizedPnlQuote, null);
  assert.equal(view.kind, "open");
}

function testTwoBuysDifferentPrices() {
  const acc = computePairPosition(
    [buy(PAIR_WETH, tok("100"), weth("1"), "10"), buy(PAIR_WETH, tok("100"), weth("3"), "30")],
    PAIR_WETH,
  );
  assert.equal(acc.quantityRaw, tok("200"));
  assert.equal(acc.costBasisQuoteRaw, weth("4"));
  const view = presentPairPosition({
    accounting: acc,
    onChainBalanceRaw: tok("200"),
    priceQuote: "0.02",
    priceUsd: "0.2",
    quoteDecimals: 18,
  });
  assert.ok(view.averageEntryQuote);
  assert.match(view.averageEntryQuote!, /^0\.02/);
}

function testPartialSell() {
  const acc = computePairPosition(
    [buy(PAIR_WETH, tok("200"), weth("4"), "4000"), sell(PAIR_WETH, tok("50"), weth("1.2"), "1200")],
    PAIR_WETH,
  );
  assert.equal(acc.quantityRaw, tok("150"));
  assert.equal(acc.costBasisQuoteRaw, weth("3"));
  assert.equal(acc.realizedPnlQuoteRaw, weth("0.2"));
  assert.equal(acc.sellCount, 1);
}

function testFullSell() {
  const acc = computePairPosition(
    [buy(PAIR_WETH, tok("200"), weth("4"), "4000"), sell(PAIR_WETH, tok("200"), weth("5"), "5000")],
    PAIR_WETH,
  );
  assert.equal(acc.quantityRaw, 0n);
  assert.equal(acc.costBasisQuoteRaw, 0n);
  assert.equal(acc.realizedPnlQuoteRaw, weth("1"));
  const view = presentPairPosition({
    accounting: acc,
    onChainBalanceRaw: 0n,
    priceQuote: "0.03",
    priceUsd: "30",
    quoteDecimals: 18,
  });
  assert.equal(view.kind, "closed");
  assert.equal(view.hasRealizedPnl, true);
}

function testBuySellBuy() {
  const acc = computePairPosition(
    [
      buy(PAIR_WETH, tok("100"), weth("1"), "10"),
      sell(PAIR_WETH, tok("100"), weth("1.5"), "15"),
      buy(PAIR_WETH, tok("50"), weth("0.4"), "4"),
    ],
    PAIR_WETH,
  );
  assert.equal(acc.quantityRaw, tok("50"));
  assert.equal(acc.costBasisQuoteRaw, weth("0.4"));
  assert.equal(acc.realizedPnlQuoteRaw, weth("0.5"));
  assert.equal(acc.buyCount, 2);
  assert.equal(acc.sellCount, 1);
}

function testZeroPosition() {
  const acc = computePairPosition([], PAIR_WETH);
  assert.equal(acc.quantityRaw, 0n);
  assert.equal(acc.buyCount, 0);
  const view = presentPairPosition({
    accounting: acc,
    onChainBalanceRaw: 0n,
    priceQuote: "0.01",
    priceUsd: "1",
    quoteDecimals: 18,
  });
  assert.equal(view.kind, "empty");
  assert.equal(view.hasRealizedPnl, false);
}

function testNoSellOmitsRealized() {
  const acc = computePairPosition([buy(PAIR_WETH, tok("10"), weth("0.01"), "1")], PAIR_WETH);
  const view = presentPairPosition({
    accounting: acc,
    onChainBalanceRaw: tok("10"),
    priceQuote: "0.001",
    priceUsd: "1",
    quoteDecimals: 18,
  });
  assert.equal(view.hasRealizedPnl, false);
  assert.equal(view.realizedPnlQuote, null);
  assert.equal(view.realizedPnlUsd, null);
}

function testTransferMismatch() {
  const acc = computePairPosition([buy(PAIR_WETH, tok("100"), weth("1"), "10")], PAIR_WETH);
  assert.equal(isMaterialMismatch(tok("150"), acc.quantityRaw, 18), true);
  const view = presentPairPosition({
    accounting: acc,
    onChainBalanceRaw: tok("150"),
    priceQuote: "0.01",
    priceUsd: "10",
    quoteDecimals: 18,
  });
  assert.equal(view.kind, "mismatch");
  assert.equal(view.unrealizedPnlUsd, null);
  assert.equal(view.unrealizedPnlPct, null);
  assert.match(view.disclaimer ?? "", /indexed trades only|untracked cost basis/i);
}

function testPairIsolation() {
  const trades = [
    buy(PAIR_WETH, tok("100"), weth("1"), "10"),
    buy(PAIR_USDG, tok("100"), usdg("50"), "50"),
  ];
  const wethPos = computePairPosition(trades, PAIR_WETH);
  const usdgPos = computePairPosition(trades, PAIR_USDG);
  assert.equal(wethPos.costBasisQuoteRaw, weth("1"));
  assert.equal(usdgPos.costBasisQuoteRaw, usdg("50"));
  assert.equal(wethPos.quantityRaw, tok("100"));
  assert.equal(usdgPos.quantityRaw, tok("100"));
  assert.notEqual(wethPos.costBasisQuoteRaw, usdgPos.costBasisQuoteRaw);
}

function testWeth18Dec() {
  const fee = weth("0.003");
  const spend = weth("1");
  assert.equal(spend, weth("0.997") + fee);
  const acc = computePairPosition([buy(PAIR_WETH, tok("263266.78"), spend, "3200")], PAIR_WETH);
  assert.equal(acc.costBasisQuoteRaw, spend);
  assert.notEqual(acc.costBasisQuoteRaw, spend - fee);
}

function testUsdg6Dec() {
  const acc = computePairPosition([buy(PAIR_USDG, tok("10"), usdg("1.25"), "1.25")], PAIR_USDG);
  assert.equal(acc.costBasisQuoteRaw, usdg("1.25"));
  const view = presentPairPosition({
    accounting: acc,
    onChainBalanceRaw: tok("10"),
    priceQuote: "0.125",
    priceUsd: "0.125",
    quoteDecimals: 6,
    quoteSymbol: "USDG",
  });
  assert.ok(view.costBasisQuoteRaw === usdg("1.25"));
  assert.ok(view.averageEntryQuote);
}

function testFeeInclusionSemantics() {
  const quoteInIncludingFee = weth("1");
  const fee = weth("0.003");
  const netToReserve = quoteInIncludingFee - fee;
  const acc = computePairPosition(
    [
      {
        pairId: PAIR_WETH,
        side: "BUY",
        baseAmountRaw: tok("100"),
        quoteAmountRaw: quoteInIncludingFee,
        feeRaw: fee,
        valueUsd: "3200",
      },
      {
        pairId: PAIR_WETH,
        side: "SELL",
        baseAmountRaw: tok("100"),
        quoteAmountRaw: weth("1.1"),
        feeRaw: weth("0.0033"),
        valueUsd: "3520",
      },
    ],
    PAIR_WETH,
  );
  assert.equal(acc.costBasisQuoteRaw, 0n);
  assert.equal(acc.realizedPnlQuoteRaw, weth("0.1"));
  assert.notEqual(acc.totalBoughtQuoteRaw, netToReserve);
  assert.equal(acc.totalBoughtQuoteRaw, quoteInIncludingFee);
}

function testNoNanInfinity() {
  const acc = computePairPosition(
    [buy(PAIR_WETH, tok("1"), 1n, "0"), sell(PAIR_WETH, tok("1"), 1n, "0")],
    PAIR_WETH,
  );
  const view = presentPairPosition({
    accounting: acc,
    onChainBalanceRaw: 0n,
    priceQuote: "0",
    priceUsd: "0",
    quoteDecimals: 18,
  });
  const blob = JSON.stringify(view, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  assert.doesNotMatch(blob, /NaN|Infinity/);
  assert.equal(view.unrealizedPnlPct, null);
}

testSingleBuy();
testTwoBuysDifferentPrices();
testPartialSell();
testFullSell();
testBuySellBuy();
testZeroPosition();
testNoSellOmitsRealized();
testTransferMismatch();
testPairIsolation();
testWeth18Dec();
testUsdg6Dec();
testFeeInclusionSemantics();
testNoNanInfinity();
console.log("validate-position-accounting: PASS");
