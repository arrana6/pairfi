// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {BaseTest} from "./BaseTest.t.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {BondingCurve} from "../src/bonding/BondingCurve.sol";
import {IBondingCurve} from "../src/interfaces/IBondingCurve.sol";

contract FuzzTest is BaseTest {
    address internal token;
    BondingCurve internal curve;

    function setUp() public override {
        super.setUp();
        (, token, curve) = _launch(creator, "AI Dog", "AIDOG", address(nvda));
        nvda.mint(alice, type(uint128).max);
    }

    /// buy never yields more than the remaining curve supply and never under-collects quote
    function testFuzz_buy_boundedByCurveSupply(uint256 quoteIn) public {
        quoteIn = bound(quoteIn, 1, type(uint112).max);
        (uint256 out, uint256 used, uint256 fee) = curve.quoteBuy(quoteIn);
        assertLe(out, curve.curveSupply());
        assertLe(used, quoteIn);
        assertLe(fee, used);
        if (out == 0) {
            vm.expectRevert(BondingCurve.ZeroAmount.selector);
            vm.prank(alice);
            curve.buy(quoteIn, 0, block.timestamp + 1);
            return;
        }
        uint256 got = _buy(curve, alice, quoteIn);
        assertEq(got, out);
        assertEq(curve.tokensSold(), out);
        assertEq(curve.realQuoteReserve(), used - fee);
        assertEq(IERC20(token).balanceOf(address(curve)), TOTAL_SUPPLY - out);
    }

    /// selling what you just bought never returns more quote than you paid (net of fees)
    function testFuzz_roundTrip_neverProfitable(uint256 quoteIn) public {
        quoteIn = bound(quoteIn, 1e6, curve.graduationTarget() - 1);
        uint256 before = nvda.balanceOf(alice);
        uint256 out = _buy(curve, alice, quoteIn);
        if (curve.state() != IBondingCurve.CurveState.ACTIVE) return;
        _sell(curve, alice, out);
        assertLe(nvda.balanceOf(alice), before);
        assertEq(curve.tokensSold(), 0);
    }

    /// two-step buys collect at least as much quote for the same tokens as one step (monotone pricing)
    function testFuzz_splitBuys_costNoLess(uint256 a, uint256 b) public {
        a = bound(a, 1e9, 100 ether);
        b = bound(b, 1e9, 100 ether);
        (uint256 outSingle,,) = curve.quoteBuy(a + b);
        uint256 out1 = _buy(curve, alice, a);
        uint256 out2 = _buy(curve, alice, b);
        // constant-product pricing is path independent up to per-trade fee rounding
        assertApproxEqRel(out1 + out2, outSingle, 1e9);
    }

    /// sells with arbitrary partials keep reserve >= sum of what remains owed by the curve invariant
    function testFuzz_partialSells(uint256 buyAmt, uint256 sellFraction) public {
        buyAmt = bound(buyAmt, 1e9, curve.graduationTarget() / 2);
        sellFraction = bound(sellFraction, 1, 10_000);
        uint256 out = _buy(curve, alice, buyAmt);
        uint256 toSell = (out * sellFraction) / 10_000;
        if (toSell == 0) return;
        (uint256 q, uint256 fee) = curve.quoteSell(toSell);
        assertLe(q + fee, curve.realQuoteReserve());
        _sell(curve, alice, toSell);
        assertEq(curve.tokensSold(), out - toSell);
    }

    /// fee split always sums to the fee charged
    function testFuzz_feeSplit(uint16 c, uint16 p, uint256 quoteIn) public {
        c = uint16(bound(c, 0, 150));
        p = uint16(bound(p, 0, 150));
        quoteIn = bound(quoteIn, 1e6, curve.graduationTarget() / 2);
        vm.prank(feeAdmin);
        feeManager.setTradingFee(c, p);
        (,, uint256 fee) = curve.quoteBuy(quoteIn);
        _buy(curve, alice, quoteIn);
        assertEq(curve.creatorFeesAccrued() + curve.protocolFeesAccrued(), fee);
        assertEq(fee, (quoteIn * (uint256(c) + p)) / 10_000);
    }

    /// graduation is reached exactly when the target is crossed, regardless of purchase path
    function testFuzz_graduationThreshold(uint8 steps) public {
        steps = uint8(bound(steps, 1, 20));
        uint256 target = curve.graduationTarget();
        uint256 chunk = target / steps + 1;
        for (uint256 i = 0; i < steps; i++) {
            if (curve.state() != IBondingCurve.CurveState.ACTIVE) break;
            bool wasBelow = curve.realQuoteReserve() < target;
            _buy(curve, alice, chunk);
            bool crossed = curve.realQuoteReserve() >= target || curve.tokensSold() >= curve.curveSupply();
            if (wasBelow && crossed) {
                assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATING));
            } else {
                assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.ACTIVE));
            }
        }
    }

    /// extreme quote decimals still produce sane curve parameters
    function testFuzz_previewCurve_scalesWithPrice(uint64 priceE8) public {
        priceE8 = uint64(bound(priceE8, 1e6, 1_000_000e8)); // $0.01 .. $1M
        nvdaFeed.setAnswer(int256(uint256(priceE8)));
        (uint256 target, uint256 vQ0, uint256 vT0, uint256 S) = factory.previewCurve(address(nvda));
        assertGt(target, 0);
        assertGt(vQ0, 0);
        assertGt(vT0, S);
        assertLt(S, TOTAL_SUPPLY);
    }
}
