// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice LOCAL FORK ONLY — PairFi V4 graduation against the real Robinhood Chain 4663 PoolManager.
///
/// Dedicated command (no credentials, no --broadcast). Prefer Anvil holding block 61429842:
///   ROBINHOOD_MAINNET_RPC=http://127.0.0.1:8546 FOUNDRY_PROFILE=fork forge test -vvv

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {console2} from "forge-std/console2.sol";

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {FixedPoint96} from "@uniswap/v4-core/src/libraries/FixedPoint96.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {LiquidityAmounts} from "@uniswap/v4-periphery/src/libraries/LiquidityAmounts.sol";

import {PairFiFactory} from "../src/core/PairFiFactory.sol";
import {BondingCurve} from "../src/bonding/BondingCurve.sol";
import {IBondingCurve} from "../src/interfaces/IBondingCurve.sol";
import {IPairRegistry} from "../src/interfaces/IPairRegistry.sol";
import {IGraduationLocker} from "../src/interfaces/IGraduationLocker.sol";
import {PairFiGraduationHook} from "../src/v4/PairFiGraduationHook.sol";
import {GraduationLocker} from "../src/v4/GraduationLocker.sol";
import {ForkLiquidityAttacker} from "./ForkV4Routers.sol";
import {ICanonicalWeth, IStateView, Robinhood4663ForkBase} from "./Robinhood4663ForkBase.sol";

contract Robinhood4663V4GraduationTest is Robinhood4663ForkBase {
    using StateLibrary for IPoolManager;

    struct WethRun {
        bytes32 pairId;
        address token;
        BondingCurve curve;
        uint256 remainingBase;
        uint256 realQuote;
        uint256 creatorFees;
        uint256 protocolFees;
        uint256 price;
        uint160 expectedSqrt;
    }

    WethRun internal weth;

    function test_wethGraduationAgainstRealPoolManager() public {
        _logForkAddresses();
        _wrapUnwrapCheck();
        _launchWethMarket();
        _thresholdWethMarket();
        _strangerPreInitializeWeth();
        _graduateWethMarket();
        _assertWethPoolAndPrice();
        _assertWethDustAndFees(weth.curve, weth.token, weth.creatorFees, weth.protocolFees);
        PoolKey memory key = v4lm.derivePoolKey(weth.token, WETH);
        IGraduationLocker.Position memory pos = locker.positionOf(weth.pairId);
        _assertPrincipalLocked(key, pos, weth.pairId);
        _assertThirdPartyLp(key, pos, weth.token, WETH, alice);
        _assertDonateDoesNotUnlock(key, pos, weth.token, WETH, alice);
        _assertWethSwaps(key, pos, weth.token, alice);
        vm.expectRevert(GraduationLocker.NoPrincipalWithdrawal.selector);
        locker.decreaseLiquidity(weth.pairId, 1);
        vm.expectRevert(GraduationLocker.NoPrincipalWithdrawal.selector);
        locker.withdrawPrincipal(admin, 1);
    }

    function _logForkAddresses() internal view {
        console2.log("=== LOCAL FORK ONLY WETH PATH ===");
        console2.log("fork block", FORK_BLOCK);
        console2.log("fork timestamp", FORK_BLOCK_TIMESTAMP);
        console2.log("hook flags", uint256(uint160(address(hook)) & Hooks.ALL_HOOK_MASK));
        console2.logBytes32(hookSalt);
        _logLocal("hook", address(hook));
        _logLocal("locker", address(locker));
        _logLocal("v4lm", address(v4lm));
        _logLocal("factory", address(factory));
        _logLocal("access", address(access));
        _logLocal("emergencyManager", address(emergencyManager));
        _logLocal("assetRegistry", address(assetRegistry));
        _logLocal("oracleAdapter", address(oracle));
        _logLocal("pairRegistry", address(pairRegistry));
        _logLocal("feeManager", address(feeManager));
        _logLocal("treasury", address(treasury));
        _logLocal("tokenFactory", address(tokenFactory));
        _logLocal("curveFactory", address(curveFactory));
        _logLocal("wethFeed LOCAL TEST ORACLE", address(wethFeed));
        _logLocal("usdgFeed LOCAL TEST ORACLE", address(usdgFeed));
        (uint256 targetQuote, uint256 virtualQuote,, uint256 curveSupply) = factory.previewCurve(WETH);
        console2.log("target USD 1e18", GRADUATION_USD);
        console2.log("target quote raw", targetQuote);
        console2.log("virtual quote", virtualQuote);
        console2.log("curve supply", curveSupply);
        console2.log("amm-reserved inventory", TOTAL_SUPPLY - curveSupply);
        console2.log("WETH wrapped from Anvil ETH", wethWrappedFromAnvilEth);
    }

    function _wrapUnwrapCheck() internal {
        uint256 wrapBefore = ICanonicalWeth(WETH).balanceOf(alice);
        vm.prank(alice);
        ICanonicalWeth(WETH).withdraw(1 ether);
        vm.prank(alice);
        ICanonicalWeth(WETH).deposit{value: 1 ether}();
        assertEq(ICanonicalWeth(WETH).balanceOf(alice), wrapBefore, "wrap/unwrap");
    }

    function _launchWethMarket() internal {
        uint256 g0 = gasleft();
        (weth.pairId, weth.token, weth.curve) = _launch(creator, "Fork WETH Pup", "FWETH", WETH);
        console2.log("launch gas approx", g0 - gasleft());
        _logLocal("WETH PairFi token", weth.token);
        _logLocal("WETH curve", address(weth.curve));
        console2.logBytes32(weth.pairId);
        assertEq(IERC20Metadata(weth.token).decimals(), 18);
        assertEq(weth.curve.quoteAsset(), WETH);
        assertEq(uint8(weth.curve.state()), uint8(IBondingCurve.CurveState.ACTIVE));
    }

    function _thresholdWethMarket() internal {
        uint256 g0 = gasleft();
        _reachGraduation(weth.curve, alice);
        console2.log("threshold buy gas approx", g0 - gasleft());
        weth.remainingBase = weth.curve.totalSupply() - weth.curve.tokensSold();
        weth.realQuote = weth.curve.realQuoteReserve();
        weth.creatorFees = weth.curve.creatorFeesAccrued();
        weth.protocolFees = weth.curve.protocolFeesAccrued();
        weth.price = weth.curve.currentPrice();
        console2.log("tokensSold", weth.curve.tokensSold());
        console2.log("remaining base", weth.remainingBase);
        console2.log("realQuoteReserve", weth.realQuote);
        console2.log("creatorFeesAccrued", weth.creatorFees);
        console2.log("protocolFeesAccrued", weth.protocolFees);
        console2.log("currentPrice", weth.price);
        assertEq(uint8(weth.curve.state()), uint8(IBondingCurve.CurveState.GRADUATING));
        assertEq(uint8(pairRegistry.getPair(weth.pairId).status), uint8(IPairRegistry.MarketStatus.GRADUATING));
    }

    function _strangerPreInitializeWeth() internal {
        PoolKey memory key = v4lm.derivePoolKey(weth.token, WETH);
        vm.prank(stranger);
        // Real 4663 PoolManager wraps hook UnauthorizedInitialize in CustomRevert.WrappedError.
        vm.expectPartialRevert(CustomRevert.WrappedError.selector);
        POOL_MANAGER.initialize(key, independentSqrtPriceX96(1, 1e18));
        (uint160 preSqrt,,,) = _slot0(v4lm.derivePoolId(weth.token, WETH));
        assertEq(preSqrt, 0, "pool must stay uninitialized");
        assertEq(uint8(weth.curve.state()), uint8(IBondingCurve.CurveState.GRADUATING));
        assertEq(weth.curve.realQuoteReserve(), weth.realQuote);
        assertEq(IERC20(weth.token).balanceOf(address(weth.curve)), weth.remainingBase);
    }

    function _graduateWethMarket() internal {
        weth.expectedSqrt = independentSqrtFromCurve(weth.token, WETH, weth.price);
        uint256 g0 = gasleft();
        vm.prank(bob);
        address returned = weth.curve.graduate();
        console2.log("graduate gas approx", g0 - gasleft());
        assertEq(returned, address(locker), "LOCAL FORK ONLY locker");
        assertEq(uint8(weth.curve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
        assertEq(uint8(pairRegistry.getPair(weth.pairId).status), uint8(IPairRegistry.MarketStatus.GRADUATED));
        assertEq(weth.curve.ammPool(), address(0));
        assertEq(weth.curve.realQuoteReserve(), 0);
    }

    function _assertWethPoolAndPrice() internal view {
        IPairRegistry.V4Graduation memory g = pairRegistry.getV4Graduation(weth.pairId);
        IGraduationLocker.Position memory pos = locker.positionOf(weth.pairId);
        assertEq(g.locker, address(locker));
        assertEq(g.hook, address(hook));
        assertEq(g.fee, FEE);
        assertEq(g.tickSpacing, TICK_SPACING);
        assertTrue(g.poolId != bytes32(0));
        assertTrue(g.positionId != 0);
        assertEq(pos.poolId, g.poolId);
        assertEq(pos.salt, weth.pairId);
        assertEq(pos.tickLower, -887220);
        assertEq(pos.tickUpper, 887220);
        assertGt(pos.liquidity, 0);
        assertEq(_ownedLiquidity(pos.poolId, address(locker), pos.tickLower, pos.tickUpper, pos.salt), pos.liquidity);
        assertEq(POOL_MANAGER.getLiquidity(PoolId.wrap(pos.poolId)), pos.liquidity);
        console2.logBytes32(g.poolId);
        console2.log("positionId", g.positionId);
        console2.log("locker liquidity", pos.liquidity);
        (uint160 actualSqrt,,,) = _slot0(g.poolId);
        (uint160 viewSqrt,,,) = IStateView(STATE_VIEW).getSlot0(PoolId.wrap(g.poolId));
        assertEq(actualSqrt, viewSqrt, "StateView vs StateLibrary");
        uint256 priceDiff = actualSqrt > weth.expectedSqrt ? actualSqrt - weth.expectedSqrt : weth.expectedSqrt - actualSqrt;
        console2.log("independent sqrtPriceX96", weth.expectedSqrt);
        console2.log("real PoolManager sqrtPriceX96", actualSqrt);
        console2.log("sqrtPrice abs diff", priceDiff);
        assertEq(actualSqrt, weth.expectedSqrt, "WETH opening price mismatch vs independent sqrt");
    }

    function test_usdg18_6GraduationAgainstRealPoolManager() public {
        console2.log("=== LOCAL FORK ONLY USDG 18/6 PATH ===");
        console2.log(usdgFundingMethod);
        uint256 usdgUsd = _chooseUsdgTestTarget();
        console2.log("USDG test-only graduation USD 1e18", usdgUsd);

        (bytes32 pairId, address token, BondingCurve curve) = _launch(creator, "Fork USDG Pup", "FUSDG", USDG);
        assertEq(IERC20Metadata(token).decimals(), 18);
        assertEq(IERC20Metadata(USDG).decimals(), 6);
        _logLocal("USDG PairFi token", token);
        _logLocal("USDG curve", address(curve));

        _reachGraduation(curve, alice);
        uint256 price = curve.currentPrice();
        require(price > 0, "USDG currentPrice rounded to 0; increase test target");
        uint256 creatorFees = curve.creatorFeesAccrued();
        uint256 protocolFees = curve.protocolFeesAccrued();
        uint256 realQuote = curve.realQuoteReserve();
        _requirePredictedDustOk(token, remainingBaseOf(curve), realQuote, price);

        uint160 expectedSqrt = independentSqrtFromCurve(token, USDG, price);
        vm.prank(bob);
        curve.graduate();

        IGraduationLocker.Position memory pos = locker.positionOf(pairId);
        console2.logBytes32(pos.poolId);
        console2.log("USDG locker liquidity", pos.liquidity);
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
        assertEq(pos.tickLower, -887220);
        assertEq(pos.tickUpper, 887220);
        assertEq(pos.salt, pairId);
        assertGt(pos.liquidity, 0);
        assertEq(_ownedLiquidity(pos.poolId, address(locker), pos.tickLower, pos.tickUpper, pos.salt), pos.liquidity);
        _assertUsdgPrice(pairId, token, expectedSqrt, price);

        _assertUsdgDustAndFees(curve, token, creatorFees, protocolFees, realQuote);
        _assertUsdgSwap(v4lm.derivePoolKey(token, USDG), pos, token, alice);
    }

    function _assertWethDustAndFees(BondingCurve curve, address token, uint256 creatorFees, uint256 protocolFees)
        internal
    {
        uint256 dustBase = curve.graduationDustBase();
        uint256 dustQuote = curve.graduationDustQuote();
        console2.log("WETH dust base", dustBase);
        console2.log("WETH dust quote", dustQuote);
        console2.log("dust cap base", locker.maxDust(token));
        console2.log("dust cap quote", locker.maxDust(WETH));
        assertLe(dustBase, locker.maxDust(token));
        assertLe(dustQuote, locker.maxDust(WETH));
        assertEq(dustBase, IERC20(token).balanceOf(address(curve)));
        assertEq(dustQuote, IERC20(WETH).balanceOf(address(curve)) - (curve.creatorFeesAccrued() + curve.protocolFeesAccrued()));
        assertEq(curve.creatorFeesAccrued(), creatorFees);
        assertEq(curve.protocolFeesAccrued(), protocolFees);
        if (creatorFees > 0) {
            vm.prank(creator);
            curve.claimCreatorFees();
        }
        if (protocolFees > 0) {
            curve.sweepProtocolFees();
        }
        assertEq(curve.graduationDustBase(), dustBase);
        assertEq(curve.graduationDustQuote(), dustQuote);
        assertEq(IERC20(token).balanceOf(address(curve)), dustBase);
        assertEq(IERC20(WETH).balanceOf(address(curve)), dustQuote);
    }

    function _assertUsdgDustAndFees(
        BondingCurve curve,
        address token,
        uint256 creatorFees,
        uint256 protocolFees,
        uint256 realQuoteBefore
    ) internal view {
        uint256 dustBase = curve.graduationDustBase();
        uint256 dustQuote = curve.graduationDustQuote();
        console2.log("USDG dust base", dustBase);
        console2.log("USDG dust quote", dustQuote);
        console2.log("USDG dust cap base", locker.maxDust(token));
        console2.log("USDG dust cap quote", locker.maxDust(USDG));
        assertLe(dustBase, locker.maxDust(token));
        assertLe(dustQuote, locker.maxDust(USDG));
        assertEq(locker.maxDust(USDG), 1_000);
        assertEq(curve.creatorFeesAccrued(), creatorFees);
        assertEq(curve.protocolFeesAccrued(), protocolFees);
        assertEq(curve.realQuoteReserve(), 0);
        assertTrue(realQuoteBefore > 0);
    }

    function test_atomicFailureRetryAndS2() public {
        (bytes32 failId, address failToken, BondingCurve failCurve) = _launch(creator, "Fail Pup", "FFAIL", WETH);
        _reachGraduation(failCurve, alice);
        uint256 quoteHeld = failCurve.realQuoteReserve();
        uint256 tokenHeld = IERC20(failToken).balanceOf(address(failCurve));
        uint256 fees = failCurve.creatorFeesAccrued() + failCurve.protocolFeesAccrued();
        uint256 dustB = failCurve.graduationDustBase();
        uint256 dustQ = failCurve.graduationDustQuote();

        bytes memory hookCode = address(hook).code;
        vm.etch(address(hook), hex"5f5ffd");
        vm.expectRevert();
        failCurve.graduate();

        assertEq(uint8(failCurve.state()), uint8(IBondingCurve.CurveState.GRADUATING));
        assertEq(uint8(pairRegistry.getPair(failId).status), uint8(IPairRegistry.MarketStatus.GRADUATING));
        assertEq(failCurve.realQuoteReserve(), quoteHeld);
        assertEq(IERC20(failToken).balanceOf(address(failCurve)), tokenHeld);
        assertEq(failCurve.creatorFeesAccrued() + failCurve.protocolFeesAccrued(), fees);
        assertEq(failCurve.graduationDustBase(), dustB);
        assertEq(failCurve.graduationDustQuote(), dustQ);
        assertEq(pairRegistry.getV4Graduation(failId).positionId, 0);
        assertEq(pairRegistry.getV4Graduation(failId).poolId, bytes32(0));
        assertEq(locker.positionOf(failId).liquidity, 0);

        vm.etch(address(hook), hookCode);
        failCurve.graduate();
        assertEq(uint8(failCurve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
        assertTrue(pairRegistry.getV4Graduation(failId).positionId != 0);
        assertEq(pairRegistry.getV4Graduation(failId).poolId, v4lm.derivePoolId(failToken, WETH));

        (bytes32 pauseId,, BondingCurve pauseCurve) = _launch(creator, "Pause Pup", "FPAUS", WETH);
        _reachGraduation(pauseCurve, alice);
        vm.prank(riskManager);
        pairRegistry.pauseMarket(pauseId, "hold");
        pauseCurve.graduate();
        assertEq(uint8(pauseCurve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
        assertEq(uint8(pairRegistry.getPair(pauseId).status), uint8(IPairRegistry.MarketStatus.GRADUATED));

        (bytes32 depId,, BondingCurve depCurve) = _launch(creator, "Dep Pup", "FDEP", WETH);
        _reachGraduation(depCurve, alice);
        vm.prank(admin);
        pairRegistry.deprecateMarket(depId, "sunset");
        depCurve.graduate();
        assertEq(uint8(depCurve.state()), uint8(IBondingCurve.CurveState.GRADUATED));

        (bytes32 globId, address globToken, BondingCurve globCurve) = _launch(creator, "Glob Pup", "FGLOB", WETH);
        _reachGraduation(globCurve, alice);
        bytes32 expectedPool = v4lm.derivePoolId(globToken, WETH);
        vm.prank(emergency);
        emergencyManager.pauseTrading();
        vm.expectRevert(BondingCurve.TradingPausedGlobally.selector);
        globCurve.graduate();
        vm.prank(alice);
        vm.expectRevert(BondingCurve.UnauthorizedRecovery.selector);
        globCurve.completeGraduation();
        vm.prank(emergency);
        globCurve.completeGraduation();
        assertEq(uint8(globCurve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
        IPairRegistry.V4Graduation memory rec = pairRegistry.getV4Graduation(globId);
        assertEq(rec.poolId, expectedPool);
        assertEq(rec.hook, address(hook));
        assertEq(rec.locker, address(locker));
        assertEq(rec.fee, FEE);
        assertEq(rec.tickSpacing, TICK_SPACING);
        assertEq(locker.positionOf(globId).salt, globId);
    }

    function _assertPrincipalLocked(PoolKey memory key, IGraduationLocker.Position memory pos, bytes32 pairId) internal {
        IPoolManager.ModifyLiquidityParams memory params = IPoolManager.ModifyLiquidityParams({
            tickLower: pos.tickLower,
            tickUpper: pos.tickUpper,
            liquidityDelta: -int256(uint256(pos.liquidity)),
            salt: pos.salt
        });

        uint256 creatorWeth = IERC20(WETH).balanceOf(creator);
        uint256 adminWeth = IERC20(WETH).balanceOf(admin);
        uint256 treasuryWeth = IERC20(WETH).balanceOf(address(treasury));
        uint256 strangerWeth = IERC20(WETH).balanceOf(stranger);
        uint128 beforeLiq = pos.liquidity;

        vm.prank(creator);
        vm.expectRevert();
        attacker.attack(key, params);
        vm.prank(admin);
        vm.expectRevert();
        attacker.attack(key, params);
        vm.prank(stranger);
        vm.expectRevert();
        attacker.attack(key, params);

        bytes memory lockerCode = address(locker).code;
        ForkLiquidityAttacker etched = new ForkLiquidityAttacker(POOL_MANAGER);
        vm.etch(address(locker), address(etched).code);
        // Real 4663 PoolManager wraps GraduationLiquidityLocked in CustomRevert.WrappedError.
        vm.expectPartialRevert(CustomRevert.WrappedError.selector);
        ForkLiquidityAttacker(address(locker)).attack(key, params);
        vm.etch(address(locker), lockerCode);

        assertEq(_lockerLiq(pos), beforeLiq);
        assertEq(IERC20(WETH).balanceOf(creator), creatorWeth);
        assertEq(IERC20(WETH).balanceOf(admin), adminWeth);
        assertEq(IERC20(WETH).balanceOf(address(treasury)), treasuryWeth);
        assertEq(IERC20(WETH).balanceOf(stranger), strangerWeth);
        assertEq(pairId, pos.salt);
    }

    function _aliceLp(IGraduationLocker.Position memory pos) internal view returns (uint128) {
        return _ownedLiquidity(pos.poolId, address(lpRouter), pos.tickLower, pos.tickUpper, bytes32("alice"));
    }

    function _assertThirdPartyLp(
        PoolKey memory key,
        IGraduationLocker.Position memory pos,
        address token,
        address quote,
        address who
    ) internal {
        uint128 addLiq = _thirdPartyLiquidity(pos, token, quote);
        if (IERC20(token).balanceOf(who) < 1e15) deal(token, who, 1e15);
        vm.startPrank(who);
        IERC20(token).approve(address(lpRouter), type(uint256).max);
        IERC20(quote).approve(address(lpRouter), type(uint256).max);
        IPoolManager.ModifyLiquidityParams memory params = IPoolManager.ModifyLiquidityParams({
            tickLower: pos.tickLower, tickUpper: pos.tickUpper, liquidityDelta: int256(uint256(addLiq)), salt: bytes32("alice")
        });
        lpRouter.modify(key, params);
        assertEq(_aliceLp(pos), addLiq);
        uint128 lockerBefore = _lockerLiq(pos);
        params.liquidityDelta = -int256(uint256(addLiq));
        lpRouter.modify(key, params);
        vm.stopPrank();
        assertEq(_aliceLp(pos), 0);
        assertEq(_lockerLiq(pos), lockerBefore);
        assertEq(lockerBefore, pos.liquidity);
    }

    function _thirdPartyLiquidity(IGraduationLocker.Position memory pos, address token, address quote)
        internal
        view
        returns (uint128 addLiq)
    {
        (uint160 sqrt,,,) = _slot0(pos.poolId);
        addLiq = LiquidityAmounts.getLiquidityForAmounts(
            sqrt,
            TickMath.getSqrtPriceAtTick(pos.tickLower),
            TickMath.getSqrtPriceAtTick(pos.tickUpper),
            token < quote ? 1e15 : 1e12,
            token < quote ? 1e12 : 1e15
        );
        require(addLiq > 0, "third-party liq=0");
    }

    function _assertDonateDoesNotUnlock(
        PoolKey memory key,
        IGraduationLocker.Position memory pos,
        address token,
        address quote,
        address who
    ) internal {
        (uint256 g0Before, uint256 g1Before) = POOL_MANAGER.getFeeGrowthGlobals(PoolId.wrap(pos.poolId));
        vm.startPrank(who);
        IERC20(token).approve(address(donateRouter), type(uint256).max);
        IERC20(quote).approve(address(donateRouter), type(uint256).max);
        bool tokenIs0 = token < quote;
        donateRouter.donate(key, tokenIs0 ? 1e12 : 1e10, tokenIs0 ? 1e10 : 1e12);
        vm.stopPrank();
        (uint256 g0After, uint256 g1After) = POOL_MANAGER.getFeeGrowthGlobals(PoolId.wrap(pos.poolId));
        assertTrue(g0After > g0Before || g1After > g1Before);
        assertEq(_ownedLiquidity(pos.poolId, address(locker), pos.tickLower, pos.tickUpper, pos.salt), pos.liquidity);
    }

    function _lockerLiq(IGraduationLocker.Position memory pos) internal view returns (uint128) {
        return _ownedLiquidity(pos.poolId, address(locker), pos.tickLower, pos.tickUpper, pos.salt);
    }

    function _swapExactIn(PoolKey memory key, bool zeroForOne, uint256 amountIn) internal {
        swapRouter.swap(
            key,
            IPoolManager.SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(amountIn),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            })
        );
    }

    function _assertWethSwaps(PoolKey memory key, IGraduationLocker.Position memory pos, address token, address who)
        internal
    {
        bool wethIs0 = WETH < token;
        uint256 inWeth = 0.001 ether;
        uint256 tokenBefore = IERC20(token).balanceOf(who);
        (uint160 priceBefore,,,) = _slot0(pos.poolId);
        uint128 liqBefore = _lockerLiq(pos);

        vm.startPrank(who);
        IERC20(WETH).approve(address(swapRouter), type(uint256).max);
        IERC20(token).approve(address(swapRouter), type(uint256).max);
        uint256 g0 = gasleft();
        _swapExactIn(key, wethIs0, inWeth);
        console2.log("first swap gas approx", g0 - gasleft());
        uint256 tokenOut = IERC20(token).balanceOf(who) - tokenBefore;
        require(tokenOut > 0, "WETH->token out=0");
        console2.log("WETH exact in", inWeth);
        console2.log("token exact out", tokenOut);
        _swapExactIn(key, !wethIs0, tokenOut / 3);
        vm.stopPrank();

        (uint160 priceAfter,,,) = _slot0(pos.poolId);
        console2.log("price before", priceBefore);
        console2.log("price after", priceAfter);
        assertTrue(priceAfter != priceBefore, "price must move");
        assertEq(_lockerLiq(pos), liqBefore);
        assertEq(liqBefore, pos.liquidity);
    }

    function _assertUsdgSwap(PoolKey memory key, IGraduationLocker.Position memory pos, address token, address who)
        internal
    {
        uint256 inUsdg = 1e6;
        uint256 usdgBefore = IERC20(USDG).balanceOf(who);
        uint256 tokenBefore = IERC20(token).balanceOf(who);
        (uint160 priceBefore,,,) = _slot0(pos.poolId);
        uint128 liqBefore = _lockerLiq(pos);

        vm.startPrank(who);
        IERC20(USDG).approve(address(swapRouter), type(uint256).max);
        _swapExactIn(key, USDG < token, inUsdg);
        vm.stopPrank();

        console2.log("USDG exact in raw", inUsdg);
        console2.log("USDG spent raw", usdgBefore - IERC20(USDG).balanceOf(who));
        console2.log("token out", IERC20(token).balanceOf(who) - tokenBefore);
        (uint160 priceAfter,,,) = _slot0(pos.poolId);
        console2.log("USDG price before", priceBefore);
        console2.log("USDG price after", priceAfter);
        assertEq(usdgBefore - IERC20(USDG).balanceOf(who), inUsdg, "6-dec settlement");
        assertGt(IERC20(token).balanceOf(who), tokenBefore);
        assertTrue(priceAfter != priceBefore);
        assertEq(_lockerLiq(pos), liqBefore);
    }

    function remainingBaseOf(BondingCurve curve) internal view returns (uint256) {
        return curve.totalSupply() - curve.tokensSold();
    }

    function _requirePredictedDustOk(address token, uint256 baseAmt, uint256 quoteAmt, uint256 price) internal view {
        (uint256 predBase, uint256 predQuote) = _predictLeftovers(token, USDG, baseAmt, quoteAmt, price);
        console2.log("USDG predicted leftover base", predBase);
        console2.log("USDG predicted leftover quote", predQuote);
        require(predBase <= locker.maxDust(token), "predicted 18-dec leftover exceeds production dust cap");
        require(predQuote <= locker.maxDust(USDG), "predicted 6-dec leftover exceeds production dust cap");
    }

    function _assertUsdgPrice(bytes32 pairId_, address token, uint160 expectedSqrt, uint256 price) internal view {
        (uint160 actualSqrt,,,) = _slot0(pairRegistry.getV4Graduation(pairId_).poolId);
        uint256 priceDiff = actualSqrt > expectedSqrt ? actualSqrt - expectedSqrt : expectedSqrt - actualSqrt;
        console2.log("USDG independent sqrtPriceX96", expectedSqrt);
        console2.log("USDG real PoolManager sqrtPriceX96", actualSqrt);
        console2.log("USDG sqrtPrice abs diff", priceDiff);
        console2.log("USDG quotePer1e18Base", price);
        console2.log("base is currency0", token < USDG);
        assertEq(actualSqrt, expectedSqrt, "USDG 18/6 opening price mismatch vs independent sqrt");
    }

    /// @dev $10–$100 is unusable for 6-dec USDG at 1e9 supply: currentPrice() floors to 0,
    ///      and even $1,000 leaves ~1.495e8 base dust vs the production 1e8 cap.
    ///      Walk test-only targets; do not change production $100k defaults or the dust cap.
    function _chooseUsdgTestTarget() internal returns (uint256 chosen) {
        uint256[5] memory candidates = [uint256(2_000 ether), 5_000 ether, 10_000 ether, 25_000 ether, 100_000 ether];
        // Screening only: PairFi CREATE tokens sort above canonical USDG (quote = currency0).
        // Production secondary floor is $5,000; temporarily drop to the protocol min so $2,000
        // candidates can be evaluated. This does not change deployed 46630/4663 defaults.
        vm.startPrank(admin);
        factory.setLaunchConfig(
            PairFiFactory.LaunchConfig({
                totalSupply: TOTAL_SUPPLY, graduationTargetUsd: 100_000 ether, virtualQuoteBps: VIRTUAL_QUOTE_BPS
            })
        );
        factory.setSecondaryMinGraduationUsd(factory.MIN_SECONDARY_MIN_GRADUATION_USD());
        vm.stopPrank();
        address predictedToken = address(type(uint160).max);
        for (uint256 i = 0; i < candidates.length; i++) {
            vm.prank(admin);
            factory.setLaunchConfig(
                PairFiFactory.LaunchConfig({
                    totalSupply: TOTAL_SUPPLY, graduationTargetUsd: candidates[i], virtualQuoteBps: VIRTUAL_QUOTE_BPS
                })
            );
            (uint256 targetQuote, uint256 virtualQuote, uint256 virtualToken, uint256 curveSupply) = factory.previewCurve(USDG);
            uint256 vT = virtualToken - curveSupply;
            uint256 price = vT == 0 ? 0 : Math.mulDiv(virtualQuote + targetQuote, 1e18, vT);
            if (price == 0) {
                console2.log("USDG candidate rejected (price=0)", candidates[i]);
                continue;
            }
            (uint256 leftBase, uint256 leftQuote) =
                _predictLeftovers(predictedToken, USDG, TOTAL_SUPPLY - curveSupply, targetQuote, price);
            console2.log("USDG candidate USD 1e18", candidates[i]);
            console2.log("USDG candidate price", price);
            console2.log("USDG candidate leftover base", leftBase);
            console2.log("USDG candidate leftover quote", leftQuote);
            if (leftBase <= 100_000_000 && leftQuote <= 1_000) {
                chosen = candidates[i];
                return chosen;
            }
        }
        revert("no USDG test target keeps leftover under production dust caps; do not raise the cap");
    }

    function _predictLeftovers(
        address baseToken,
        address quoteAsset,
        uint256 baseAmount,
        uint256 quoteAmount,
        uint256 quotePer1e18Base
    ) internal pure returns (uint256 leftoverBase, uint256 leftoverQuote) {
        bool baseIs0 = baseToken < quoteAsset;
        uint256 amount0 = baseIs0 ? baseAmount : quoteAmount;
        uint256 amount1 = baseIs0 ? quoteAmount : baseAmount;
        (uint256 leftover0, uint256 leftover1) = _leftoversAtPrice(quotePer1e18Base, baseIs0, amount0, amount1);
        leftoverBase = baseIs0 ? leftover0 : leftover1;
        leftoverQuote = baseIs0 ? leftover1 : leftover0;
    }

    function _leftoversAtPrice(uint256 quotePer1e18Base, bool baseIs0, uint256 amount0, uint256 amount1)
        internal
        pure
        returns (uint256 leftover0, uint256 leftover1)
    {
        uint160 sqrtP = baseIs0
            ? independentSqrtPriceX96(quotePer1e18Base, 1e18)
            : independentSqrtPriceX96(1e18, quotePer1e18Base);
        uint128 liq = LiquidityAmounts.getLiquidityForAmounts(
            sqrtP, TickMath.getSqrtPriceAtTick(-887220), TickMath.getSqrtPriceAtTick(887220), amount0, amount1
        );
        (uint256 used0, uint256 used1) =
            _amountsForLiquidity(sqrtP, TickMath.getSqrtPriceAtTick(-887220), TickMath.getSqrtPriceAtTick(887220), liq);
        leftover0 = amount0 - used0;
        leftover1 = amount1 - used1;
    }

    function _amountsForLiquidity(uint160 sqrtP, uint160 sqrtA, uint160 sqrtB, uint128 liq)
        internal
        pure
        returns (uint256 amount0, uint256 amount1)
    {
        if (sqrtA > sqrtB) (sqrtA, sqrtB) = (sqrtB, sqrtA);
        if (sqrtP <= sqrtA) {
            amount0 = FullMath.mulDiv(uint256(liq) << 96, sqrtB - sqrtA, sqrtB) / sqrtA;
        } else if (sqrtP < sqrtB) {
            amount0 = FullMath.mulDiv(uint256(liq) << 96, sqrtB - sqrtP, sqrtB) / sqrtP;
            amount1 = FullMath.mulDiv(liq, sqrtP - sqrtA, FixedPoint96.Q96);
        } else {
            amount1 = FullMath.mulDiv(liq, sqrtB - sqrtA, FixedPoint96.Q96);
        }
    }
}
