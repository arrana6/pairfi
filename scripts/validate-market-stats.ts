/**
 * Market overview stats: liquidity / holders / graduation sources and full-exit semantics.
 * Does not lock in Preview-specific values — it checks the formulas against fixtures.
 */
import assert from "node:assert/strict";
import { formatGraduationPct, formatQuotePrice, formatUsd, formatUsdPrice } from "@/lib/format";
import {
  countExternalHolders,
  curveGraduationProgress,
  curveLiquidityUsdFromReserve,
  overviewLiquidityUsd,
} from "@/lib/markets/stats";

function testCurveLiquidityFromReserve() {
  // 1 WETH * $3200
  assert.equal(curveLiquidityUsdFromReserve("1000000000000000000", 18, "3200"), "3200");
  // 4 wei * $3200 = $0.0000000000000128 — below the ordinary USD floor
  const dust = curveLiquidityUsdFromReserve("4", 18, "3200");
  assert.equal(dust, "0.0000000000000128");
  assert.equal(formatUsd(dust), "$<0.000000000001");
  assert.equal(formatUsdPrice("0.000000000019788212882411217008").startsWith("$0.000000000019"), true);
  assert.equal(formatQuotePrice("0.000000000000011181035739519642", "WETH").includes("0.00000000000001118"), true);
  assert.equal(curveLiquidityUsdFromReserve("0", 18, "3200"), "0");
  assert.equal(formatUsd("0"), "$0.00");
}

function testOverviewLiquidityUsesReserveOnCurve() {
  const derived = overviewLiquidityUsd({
    status: "ACTIVE_CURVE",
    storedLiquidityUsd: "0",
    realQuoteReserve: "4",
    quoteDecimals: 18,
    quoteUsd: "3200",
  });
  assert.equal(derived, "0.0000000000000128");
  const graduated = overviewLiquidityUsd({
    status: "GRADUATED",
    storedLiquidityUsd: "12000.50",
    realQuoteReserve: "0",
    quoteDecimals: 18,
    quoteUsd: "3200",
  });
  assert.equal(graduated, "12000.50");
}

function testHoldersExcludeProtocolAndZeroBalances() {
  const curve = "0xcurve";
  const holders = [
    { wallet: curve, balance: "1000000000000000000" },
    { wallet: "0xalice", balance: "0" },
    { wallet: "0xbob", balance: "25" },
  ];
  assert.equal(countExternalHolders(holders, [curve]), 1);
  // Full exit: only the curve still holds inventory.
  assert.equal(
    countExternalHolders(
      [
        { wallet: curve, balance: "833333333333333333333333333" },
        { wallet: "0xalice", balance: "0" },
      ],
      [curve],
    ),
    0,
  );
}

function testGraduationFormulaAndTinyDisplay() {
  const fullExit = curveGraduationProgress({
    status: "ACTIVE_CURVE",
    realQuoteReserve: "4",
    graduationTarget: "31250000000000000000",
    tokensSold: "0",
    curveSupply: "833333333333333333333333333",
  });
  assert.ok(fullExit > 0 && fullExit < 1e-18, `expected dust progress, got ${fullExit}`);
  assert.equal(formatGraduationPct(fullExit), "0%");

  const meaningful = curveGraduationProgress({
    status: "ACTIVE_CURVE",
    realQuoteReserve: "1468750000000000",
    graduationTarget: "31250000000000000000",
    tokensSold: "0",
    curveSupply: "1",
  });
  // 0.00146875 / 31.25 = 0.000047 → 0.0047%
  assert.ok(Math.abs(meaningful - 0.000047) < 1e-9, `got ${meaningful}`);
  assert.equal(formatGraduationPct(meaningful), "0.0047%");

  assert.equal(
    curveGraduationProgress({
      status: "GRADUATED",
      realQuoteReserve: "0",
      graduationTarget: "1",
      tokensSold: "0",
      curveSupply: "1",
    }),
    1,
  );
}

testCurveLiquidityFromReserve();
testOverviewLiquidityUsesReserveOnCurve();
testHoldersExcludeProtocolAndZeroBalances();
testGraduationFormulaAndTinyDisplay();
console.log("validate-market-stats: PASS");
