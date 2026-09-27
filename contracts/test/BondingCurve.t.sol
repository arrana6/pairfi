// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice LEGACY / TESTNET state-machine tests for mock Uniswap V2 graduation.
///         Production target is Uniswap V4 — see test/v4/.

import {BaseTest} from "./BaseTest.t.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {BondingCurve} from "../src/bonding/BondingCurve.sol";
import {IBondingCurve} from "../src/interfaces/IBondingCurve.sol";
import {IPairRegistry} from "../src/interfaces/IPairRegistry.sol";
import {IUniswapV2Pair} from "../src/interfaces/IUniswapV2.sol";
import {LiquidityManager} from "../src/liquidity/LiquidityManager.sol";

contract BondingCurveTest is BaseTest {
    bytes32 internal pairId;
    address internal token;
    BondingCurve internal curve;

    function setUp() public override {
        super.setUp();
        (pairId, token, curve) = _launch(creator, "AI Dog", "AIDOG", address(nvda));
    }

    // ------------------------------------------------------------------ buy

    function test_buy_transfersTokensAndUpdatesReserves() public {
        uint256 quoteIn = 10 ether;
        (uint256 expectedOut, uint256 quoteUsed, uint256 fee) = curve.quoteBuy(quoteIn);
        assertEq(quoteUsed, quoteIn);
        assertEq(fee, quoteIn / 100); // 1% total fee

        uint256 before = nvda.balanceOf(alice);
        uint256 out = _buy(curve, alice, quoteIn);

        assertEq(out, expectedOut);
        assertEq(IERC20(token).balanceOf(alice), out);
        assertEq(nvda.balanceOf(alice), before - quoteIn);
        assertEq(curve.realQuoteReserve(), quoteIn - fee);
        assertEq(curve.tokensSold(), out);
        assertEq(curve.creatorFeesAccrued() + curve.protocolFeesAccrued(), fee);
        assertEq(curve.creatorFeesAccrued(), fee / 2);
    }

    function test_buy_priceIncreasesWithDemand() public {
        uint256 p0 = curve.currentPrice();
        _buy(curve, alice, 50 ether);
        uint256 p1 = curve.currentPrice();
        _buy(curve, bob, 50 ether);
        uint256 p2 = curve.currentPrice();
        assertGt(p1, p0);
        assertGt(p2, p1);
    }

    function test_buy_respectsSlippage() public {
        (uint256 expectedOut,,) = curve.quoteBuy(10 ether);
        vm.startPrank(alice);
        nvda.approve(address(curve), type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(BondingCurve.InsufficientOutput.selector, expectedOut + 1, expectedOut));
        curve.buy(10 ether, expectedOut + 1, block.timestamp + 1);
        vm.stopPrank();
    }

    function test_buy_respectsDeadline() public {
        vm.startPrank(alice);
        nvda.approve(address(curve), type(uint256).max);
        vm.expectRevert(
            abi.encodeWithSelector(BondingCurve.DeadlineExpired.selector, block.timestamp - 1, block.timestamp)
        );
        curve.buy(10 ether, 0, block.timestamp - 1);
        vm.stopPrank();
    }

    function test_buy_zeroReverts() public {
        vm.prank(alice);
        vm.expectRevert(BondingCurve.ZeroAmount.selector);
        curve.buy(0, 0, block.timestamp + 1);
    }

    function test_buy_insufficientBalanceReverts() public {
        address poor = makeAddr("poor");
        vm.startPrank(poor);
        nvda.approve(address(curve), type(uint256).max);
        vm.expectRevert();
        curve.buy(1 ether, 0, block.timestamp + 1);
        vm.stopPrank();
    }

    function test_buy_blockedWhenQuotePaused_sellStillAllowed() public {
        uint256 bought = _buy(curve, alice, 10 ether);
        vm.prank(riskManager);
        assetRegistry.pauseAsset(address(nvda), "review");

        vm.startPrank(alice);
        vm.expectRevert(BondingCurve.QuoteAssetNotActive.selector);
        curve.buy(1 ether, 0, block.timestamp + 1);
        vm.stopPrank();

        uint256 out = _sell(curve, alice, bought);
        assertGt(out, 0);
    }

    function test_buy_overshootOnlyChargesWhatIsNeeded() public {
        uint256 huge = 5_000_000 ether;
        (uint256 out, uint256 used, uint256 fee) = curve.quoteBuy(huge);
        assertEq(out, curve.curveSupply());
        assertLt(used, huge);

        uint256 before = nvda.balanceOf(alice);
        _buy(curve, alice, huge);
        assertEq(nvda.balanceOf(alice), before - used);
        assertEq(curve.tokensSold(), curve.curveSupply());
        assertEq(curve.realQuoteReserve(), used - fee);
        assertGe(curve.realQuoteReserve(), curve.graduationTarget() - 1e6); // rounding tolerance
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATING));
    }

    // ----------------------------------------------------------------- sell

    function test_sell_roundTripLosesOnlyFees() public {
        uint256 quoteIn = 100 ether;
        uint256 out = _buy(curve, alice, quoteIn);
        (uint256 expectedQuote, uint256 sellFee) = curve.quoteSell(out);

        uint256 before = nvda.balanceOf(alice);
        uint256 got = _sell(curve, alice, out);
        assertEq(got, expectedQuote);
        assertEq(nvda.balanceOf(alice), before + got);
        assertEq(IERC20(token).balanceOf(alice), 0);
        assertEq(curve.tokensSold(), 0);

        // user loses roughly 2 fees (1% in, 1% out) and nothing else beyond rounding
        uint256 lost = quoteIn - got;
        uint256 buyFee = quoteIn / 100;
        assertApproxEqAbs(lost, buyFee + sellFee, 1e6);
        assertLe(curve.realQuoteReserve(), 1e6);
    }

    function test_sell_respectsSlippage() public {
        uint256 out = _buy(curve, alice, 10 ether);
        (uint256 expected,) = curve.quoteSell(out);
        vm.startPrank(alice);
        IERC20(token).approve(address(curve), type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(BondingCurve.InsufficientOutput.selector, expected + 1, expected));
        curve.sell(out, expected + 1, block.timestamp + 1);
        vm.stopPrank();
    }

    function test_sell_moreThanSoldReverts() public {
        _buy(curve, alice, 10 ether);
        uint256 tooMany = curve.tokensSold() + 1;
        vm.startPrank(alice);
        IERC20(token).approve(address(curve), type(uint256).max);
        vm.expectRevert(BondingCurve.InsufficientReserve.selector);
        curve.sell(tooMany, 0, block.timestamp + 1);
        vm.stopPrank();
    }

    function test_multipleTraders_reserveNeverNegative() public {
        uint256 a = _buy(curve, alice, 30 ether);
        uint256 b = _buy(curve, bob, 70 ether);
        _sell(curve, alice, a);
        _sell(curve, bob, b);
        assertEq(curve.tokensSold(), 0);
        // residual dust from rounding stays in the curve, never negative
        assertLe(curve.realQuoteReserve(), 1e6);
    }

    // ------------------------------------------------------------------ fee

    function test_fees_splitAndClaim() public {
        _buy(curve, alice, 100 ether);
        uint256 creatorFees = curve.creatorFeesAccrued();
        uint256 protocolFees = curve.protocolFeesAccrued();
        assertEq(creatorFees, 0.5 ether);
        assertEq(protocolFees, 0.5 ether);

        vm.prank(alice);
        vm.expectRevert(BondingCurve.OnlyCreator.selector);
        curve.claimCreatorFees();

        vm.prank(creator);
        uint256 claimed = curve.claimCreatorFees();
        assertEq(claimed, creatorFees);
        assertEq(nvda.balanceOf(creator), creatorFees);
        assertEq(curve.creatorFeesAccrued(), 0);

        uint256 swept = curve.sweepProtocolFees();
        assertEq(swept, protocolFees);
        assertEq(nvda.balanceOf(address(treasury)), protocolFees);
    }

    function test_fees_changeAppliesToCurve() public {
        vm.prank(feeAdmin);
        feeManager.setTradingFee(25, 25); // 0.5% total
        (,, uint256 fee) = curve.quoteBuy(100 ether);
        assertEq(fee, 0.5 ether);
    }

    function test_fees_zeroFeeWorks() public {
        vm.prank(feeAdmin);
        feeManager.setTradingFee(0, 0);
        uint256 out = _buy(curve, alice, 10 ether);
        assertGt(out, 0);
        assertEq(curve.creatorFeesAccrued(), 0);
        assertEq(curve.realQuoteReserve(), 10 ether);
    }

    // ---------------------------------------------------------------- pause

    function test_pauseMarket_blocksTrading_andUnpauseRestores() public {
        uint256 bought = _buy(curve, alice, 10 ether);

        vm.prank(riskManager);
        pairRegistry.pauseMarket(pairId, "abnormal volume");
        assertTrue(curve.paused());
        assertEq(uint8(pairRegistry.getPair(pairId).status), uint8(IPairRegistry.MarketStatus.PAUSED));

        vm.startPrank(alice);
        vm.expectRevert(BondingCurve.MarketPaused.selector);
        curve.buy(1 ether, 0, block.timestamp + 1);
        IERC20(token).approve(address(curve), type(uint256).max);
        vm.expectRevert(BondingCurve.MarketPaused.selector);
        curve.sell(bought, 0, block.timestamp + 1);
        vm.stopPrank();

        vm.prank(riskManager);
        pairRegistry.unpauseMarket(pairId);
        assertFalse(curve.paused());
        assertEq(uint8(pairRegistry.getPair(pairId).status), uint8(IPairRegistry.MarketStatus.ACTIVE_CURVE));
        _buy(curve, alice, 1 ether);
    }

    function test_pause_requiresRiskOrEmergencyRole() public {
        vm.prank(alice);
        vm.expectRevert();
        pairRegistry.pauseMarket(pairId, "x");

        vm.prank(emergency);
        pairRegistry.pauseMarket(pairId, "incident");
        assertTrue(curve.paused());
    }

    function test_curveSetPaused_onlyRegistry() public {
        vm.prank(admin);
        vm.expectRevert(BondingCurve.OnlyRegistry.selector);
        curve.setPaused(true);
    }

    function test_globalTradingPause() public {
        vm.prank(emergency);
        emergencyManager.pauseTrading();
        vm.startPrank(alice);
        nvda.approve(address(curve), type(uint256).max);
        vm.expectRevert(BondingCurve.TradingPausedGlobally.selector);
        curve.buy(1 ether, 0, block.timestamp + 1);
        vm.stopPrank();

        // only super admin can lift it
        vm.prank(emergency);
        vm.expectRevert();
        emergencyManager.unpauseTrading();
        vm.prank(admin);
        emergencyManager.unpauseTrading();
        _buy(curve, alice, 1 ether);
    }

    function test_deprecateMarket_haltsCurvePermanently() public {
        vm.prank(admin);
        pairRegistry.deprecateMarket(pairId, "sunset");
        assertTrue(curve.paused());
        vm.prank(riskManager);
        vm.expectRevert();
        pairRegistry.unpauseMarket(pairId);
    }

    // ----------------------------------------------------------- graduation

    function _reachGraduation() internal {
        _buy(curve, alice, 5_000_000 ether);
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATING));
        assertEq(uint8(pairRegistry.getPair(pairId).status), uint8(IPairRegistry.MarketStatus.GRADUATING));
    }

    function test_graduation_tradingDisabledWhileGraduating() public {
        _reachGraduation();
        vm.startPrank(alice);
        nvda.approve(address(curve), type(uint256).max);
        vm.expectRevert(
            abi.encodeWithSelector(BondingCurve.CurveNotActive.selector, IBondingCurve.CurveState.GRADUATING)
        );
        curve.buy(1 ether, 0, block.timestamp + 1);
        IERC20(token).approve(address(curve), type(uint256).max);
        vm.expectRevert(
            abi.encodeWithSelector(BondingCurve.CurveNotActive.selector, IBondingCurve.CurveState.GRADUATING)
        );
        curve.sell(1 ether, 0, block.timestamp + 1);
        vm.stopPrank();
    }

    function test_graduate_migratesLiquidityAndLocksIt() public {
        _reachGraduation();
        uint256 quoteReserve = curve.realQuoteReserve();
        uint256 baseReserve = TOTAL_SUPPLY - curve.tokensSold();
        uint256 feesHeld = curve.creatorFeesAccrued() + curve.protocolFeesAccrued();

        vm.prank(bob);
        address pool = curve.graduate();

        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
        assertEq(curve.ammPool(), pool);
        assertEq(curve.realQuoteReserve(), 0);

        IPairRegistry.Pair memory p = pairRegistry.getPair(pairId);
        assertEq(uint8(p.status), uint8(IPairRegistry.MarketStatus.GRADUATED));
        assertEq(p.ammPool, pool);
        assertGt(p.graduatedAt, 0);

        // reserves landed in the pool
        (uint112 r0, uint112 r1,) = IUniswapV2Pair(pool).getReserves();
        (uint256 poolBase, uint256 poolQuote) =
            IUniswapV2Pair(pool).token0() == token ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));
        assertEq(poolBase, baseReserve);
        assertEq(poolQuote, quoteReserve);

        // LP locked in the manager, fees stay claimable in the curve
        uint256 lp = IUniswapV2Pair(pool).balanceOf(address(liquidityManager));
        assertGt(lp, 0);
        assertEq(liquidityManager.lockedLiquidity(pool), lp);
        assertEq(nvda.balanceOf(address(curve)), feesHeld);
        assertEq(IERC20(token).balanceOf(address(curve)), 0);

        // AMM opening price matches the curve's final price within rounding
        uint256 ammPrice = (poolQuote * 1e18) / poolBase;
        uint256 finalCurvePrice =
            ((curve.virtualQuote0() + quoteReserve) * 1e18) / (curve.virtualToken0() - curve.tokensSold());
        assertApproxEqRel(ammPrice, finalCurvePrice, 1e14);
    }

    function test_graduate_cannotRunTwice() public {
        _reachGraduation();
        curve.graduate();
        vm.expectRevert(
            abi.encodeWithSelector(BondingCurve.CurveNotGraduating.selector, IBondingCurve.CurveState.GRADUATED)
        );
        curve.graduate();
    }

    function test_graduate_revertsIfNotReached() public {
        _buy(curve, alice, 1 ether);
        vm.expectRevert(
            abi.encodeWithSelector(BondingCurve.CurveNotGraduating.selector, IBondingCurve.CurveState.ACTIVE)
        );
        curve.graduate();
    }

    /// @dev S2: reaching GRADUATING then pausing must not trap reserves. graduate() stays permissionless.
    function test_graduate_succeedsWhileMarketPaused_s2TrapClosed() public {
        _reachGraduation();
        vm.prank(riskManager);
        pairRegistry.pauseMarket(pairId, "hold");
        address pool = curve.graduate();
        assertTrue(pool != address(0));
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
        assertEq(uint8(pairRegistry.getPair(pairId).status), uint8(IPairRegistry.MarketStatus.GRADUATED));
    }

    function test_graduate_blockedByGlobalPause_recoveryCompletes() public {
        _reachGraduation();
        vm.prank(emergency);
        emergencyManager.pauseTrading();
        vm.expectRevert(BondingCurve.TradingPausedGlobally.selector);
        curve.graduate();

        vm.prank(alice);
        vm.expectRevert(BondingCurve.UnauthorizedRecovery.selector);
        curve.completeGraduation();

        vm.prank(admin);
        address pool = curve.completeGraduation();
        assertTrue(pool != address(0));
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
    }

    function test_graduate_succeedsAfterDeprecate_s2TrapClosed() public {
        _reachGraduation();
        vm.prank(admin);
        pairRegistry.deprecateMarket(pairId, "sunset");
        address pool = curve.graduate();
        assertTrue(pool != address(0));
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
    }

    function test_graduated_cannotTradeCurve() public {
        _reachGraduation();
        curve.graduate();
        vm.startPrank(alice);
        nvda.approve(address(curve), type(uint256).max);
        vm.expectRevert(
            abi.encodeWithSelector(BondingCurve.CurveNotActive.selector, IBondingCurve.CurveState.GRADUATED)
        );
        curve.buy(1 ether, 0, block.timestamp + 1);
        vm.stopPrank();
    }

    function test_graduated_ammSwapWorks() public {
        _reachGraduation();
        address pool = curve.graduate();

        address[] memory path = new address[](2);
        path[0] = address(nvda);
        path[1] = token;
        uint256[] memory amounts = uniRouter.getAmountsOut(1 ether, path);
        assertGt(amounts[1], 0);

        vm.startPrank(bob);
        nvda.approve(address(uniRouter), 1 ether);
        uint256 before = IERC20(token).balanceOf(bob);
        uniRouter.swapExactTokensForTokens(1 ether, amounts[1], path, bob, block.timestamp + 1);
        assertEq(IERC20(token).balanceOf(bob), before + amounts[1]);
        vm.stopPrank();
        assertTrue(pool != address(0));
    }

    function test_liquidityManager_onlyRegisteredCurve() public {
        vm.prank(alice);
        vm.expectRevert(LiquidityManager.OnlyRegisteredCurve.selector);
        liquidityManager.createPoolAndLock(token, address(nvda), 1, 1);
    }

    function test_graduation_byQuoteTarget_whenPriceMoves() public {
        // buy just below target in several steps then cross it
        uint256 target = curve.graduationTarget();
        _buy(curve, alice, (target * 60) / 100);
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.ACTIVE));
        _buy(curve, bob, (target * 50) / 100);
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATING));
        assertGe(curve.realQuoteReserve(), target);
    }

    function test_creatorFeesClaimableAfterGraduation() public {
        _reachGraduation();
        curve.graduate();
        uint256 acc = curve.creatorFeesAccrued();
        assertGt(acc, 0);
        vm.prank(creator);
        assertEq(curve.claimCreatorFees(), acc);
    }

    function test_initialize_onlyOnce_onlyFactory() public {
        vm.prank(alice);
        vm.expectRevert(BondingCurve.OnlyFactory.selector);
        curve.initialize(pairId);
        vm.prank(address(factory));
        vm.expectRevert(BondingCurve.AlreadyInitialized.selector);
        curve.initialize(pairId);
    }
}
