// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice PRODUCTION TARGET — V4 graduation failure, S2 trap, reentrancy, uniqueness, dust, FoT.

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

import {BondingCurve} from "../../src/bonding/BondingCurve.sol";
import {IBondingCurve} from "../../src/interfaces/IBondingCurve.sol";
import {IPairRegistry} from "../../src/interfaces/IPairRegistry.sol";
import {IGraduationLocker} from "../../src/interfaces/IGraduationLocker.sol";
import {IAssetRegistry} from "../../src/interfaces/IAssetRegistry.sol";
import {GraduationLocker} from "../../src/v4/GraduationLocker.sol";
import {V4LiquidityManager} from "../../src/v4/V4LiquidityManager.sol";
import {V4PriceMath} from "../../src/v4/V4PriceMath.sol";
import {PairFiGraduationHook} from "../../src/v4/PairFiGraduationHook.sol";
import {MockAggregatorV3} from "../../src/mocks/MockAggregatorV3.sol";
import {MockERC20} from "../../src/mocks/MockERC20.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {V4GraduationBase, ArmableFeeOnTransfer, RebasingQuote} from "./V4GraduationBase.t.sol";

contract V4GraduationSafetyTest is V4GraduationBase {
    using StateLibrary for IPoolManager;

    bytes32 internal pairId;
    address internal token;
    BondingCurve internal curve;

    function setUp() public override {
        super.setUp();
        (pairId, token, curve) = _launch(creator, "AI Dog", "AIDOG", address(nvda));
    }

    function test_s2_pauseThenGraduate() public {
        _reachGraduation(curve);
        vm.prank(riskManager);
        pairRegistry.pauseMarket(pairId, "hold");
        address lockerAddr = curve.graduate();
        assertEq(lockerAddr, address(locker));
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
        assertEq(uint8(pairRegistry.getPair(pairId).status), uint8(IPairRegistry.MarketStatus.GRADUATED));
        assertTrue(pairRegistry.getV4Graduation(pairId).positionId != 0);
    }

    function test_s2_deprecateThenGraduate() public {
        _reachGraduation(curve);
        vm.prank(admin);
        pairRegistry.deprecateMarket(pairId, "sunset");
        curve.graduate();
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
        assertTrue(pairRegistry.getV4Graduation(pairId).poolId != bytes32(0));
    }

    function test_s2_globalPauseBlocksGraduate_recoveryCompletes() public {
        _reachGraduation(curve);
        uint256 quoteHeld = nvda.balanceOf(address(curve));
        uint256 tokenHeld = IERC20(token).balanceOf(address(curve));

        vm.prank(emergency);
        emergencyManager.pauseTrading();
        vm.expectRevert(BondingCurve.TradingPausedGlobally.selector);
        curve.graduate();

        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATING));
        assertEq(nvda.balanceOf(address(curve)), quoteHeld);
        assertEq(IERC20(token).balanceOf(address(curve)), tokenHeld);

        vm.prank(alice);
        vm.expectRevert(BondingCurve.UnauthorizedRecovery.selector);
        curve.completeGraduation();

        vm.prank(emergency);
        curve.completeGraduation();
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
        assertTrue(pairRegistry.getV4Graduation(pairId).positionId != 0);
    }

    function test_failure_invalidPriceRevertsAndStaysGraduating() public {
        _reachGraduation(curve);
        uint256 quoteHeld = curve.realQuoteReserve();
        uint256 tokenHeld = IERC20(token).balanceOf(address(curve));
        uint256 fees = curve.creatorFeesAccrued() + curve.protocolFeesAccrued();
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATING));
        assertEq(uint8(pairRegistry.getPair(pairId).status), uint8(IPairRegistry.MarketStatus.GRADUATING));

        // graduate() reaches locker price encoding / initialize. A failing V4 price step reverts
        // the whole tx; both curve and registry stay GRADUATING; reserves are unchanged.
        vm.mockCallRevert(
            address(poolManager),
            abi.encodeWithSelector(IPoolManager.initialize.selector),
            abi.encodeWithSelector(V4PriceMath.InvalidPrice.selector)
        );
        vm.expectRevert(V4PriceMath.InvalidPrice.selector);
        curve.graduate();

        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATING));
        assertEq(uint8(pairRegistry.getPair(pairId).status), uint8(IPairRegistry.MarketStatus.GRADUATING));
        assertEq(curve.realQuoteReserve(), quoteHeld);
        assertEq(IERC20(token).balanceOf(address(curve)), tokenHeld);
        assertEq(curve.creatorFeesAccrued() + curve.protocolFeesAccrued(), fees);

        vm.clearMockedCalls();
        curve.graduate();
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
    }

    function test_failure_zeroAmountsRevertAndRetry() public {
        _reachGraduation(curve);
        vm.prank(address(curve));
        vm.expectRevert(V4LiquidityManager.ZeroLiquidity.selector);
        v4lm.graduateAndLock(pairId, token, address(nvda), 0, 1 ether, 1e18);
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATING));
        curve.graduate();
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
    }

    function test_failure_strangerCannotInitializePairFiPool() public {
        PoolKey memory key = v4lm.derivePoolKey(token, address(nvda));
        uint160 wrong = V4PriceMath.encodeSqrtRatioX96(1, 1e18);
        vm.prank(alice);
        vm.expectRevert();
        poolManager.initialize(key, wrong);

        _reachGraduation(curve);
        curve.graduate();
        assertTrue(pairRegistry.getV4Graduation(pairId).poolId != bytes32(0));
    }

    function test_poolUniqueness_cannotDepositIntoStrangerPool() public {
        // A different fee/hook is a different pool; PairFi never accepts that key.
        _reachGraduation(curve);
        curve.graduate();
        PoolKey memory key = v4lm.derivePoolKey(token, address(nvda));
        assertEq(address(key.hooks), address(hook));
        assertEq(key.fee, 3000);
        // Re-initialize the PairFi key fails (already initialized by locker).
        vm.expectRevert();
        poolManager.initialize(key, TickMath.MIN_SQRT_PRICE + 1);
    }

    function test_reentrancy_unlockCallbackOnlyPoolManager() public {
        vm.expectRevert(GraduationLocker.OnlyPoolManager.selector);
        locker.unlockCallback(abi.encode("nope"));
    }

    function test_dust_refundWithinTolerance_noTreasurySweep() public {
        _reachGraduation(curve);
        curve.graduate();
        assertEq(IERC20(token).balanceOf(address(v4lm)), 0);
        assertEq(nvda.balanceOf(address(v4lm)), 0);
        assertEq(IERC20(token).balanceOf(address(locker)), 0);
        // leftover quote on locker must be 0 (refunded or consumed)
        assertEq(nvda.balanceOf(address(locker)), 0);
        (bool ok,) = address(v4lm).call(abi.encodeWithSignature("sweepResidual(address)", address(nvda)));
        assertFalse(ok);
    }

    function test_dust_excessLeftoverReverts() public {
        GraduationLocker localLocker = _freshLocker(uint160(0xABC));
        localLocker.setLiquidityManager(address(this));

        deal(token, address(localLocker), 100 ether);
        nvda.mint(address(localLocker), 102 ether);

        vm.expectRevert();
        localLocker.lockGraduation(
            IGraduationLocker.LockParams({
                pairId: pairId,
                baseToken: token,
                quoteAsset: address(nvda),
                quotePer1e18Base: 1 ether,
                baseAmount: 100 ether,
                quoteAmount: 102 ether,
                refundTo: address(this)
            })
        );
    }

    function test_lock_malformedManagerCannotLockUnrelatedTokens() public {
        GraduationLocker localLocker = _freshLocker(uint160(0xDEF));
        localLocker.setLiquidityManager(address(this));

        MockERC20 other = new MockERC20("OTHER", "OTH", 18);
        other.mint(address(localLocker), 10 ether);
        nvda.mint(address(localLocker), 10 ether);

        vm.expectRevert(GraduationLocker.TokenMismatch.selector);
        localLocker.lockGraduation(
            IGraduationLocker.LockParams({
                pairId: pairId,
                baseToken: address(other),
                quoteAsset: address(nvda),
                quotePer1e18Base: 1 ether,
                baseAmount: 10 ether,
                quoteAmount: 10 ether,
                refundTo: address(this)
            })
        );

        vm.expectRevert(GraduationLocker.PairNotFound.selector);
        localLocker.lockGraduation(
            IGraduationLocker.LockParams({
                pairId: keccak256("unrelated"),
                baseToken: token,
                quoteAsset: address(nvda),
                quotePer1e18Base: 1 ether,
                baseAmount: 1,
                quoteAmount: 1,
                refundTo: address(this)
            })
        );
    }

    function test_feeOnTransferQuoteRejected() public {
        ArmableFeeOnTransfer fot = new ArmableFeeOnTransfer();
        MockAggregatorV3 feed = new MockAggregatorV3(8, "FOT / USD", 1e8);
        _registerAndApprove(address(fot), IAssetRegistry.AssetType.CRYPTO, "FOT", address(feed));
        fot.mint(alice, 10_000_000 ether);

        (bytes32 id,, BondingCurve c) = _launch(creator, "FoT Pup", "FOTP", address(fot));
        _reachGraduation(c);
        fot.arm();

        uint256 stateBefore = uint8(c.state());
        vm.expectRevert();
        c.graduate();
        assertEq(uint8(c.state()), stateBefore);
        assertEq(stateBefore, uint8(IBondingCurve.CurveState.GRADUATING));
        assertEq(pairRegistry.getV4Graduation(id).positionId, 0);
    }

    function test_rebasingQuotesUnsupported() public {
        // Rebasing quotes are unsupported. After the curve reaches GRADUATING, a rebase reduces
        // the curve's quote balance without a transfer so graduate() cannot move `realQuoteReserve`.
        RebasingQuote rebase = new RebasingQuote();
        MockAggregatorV3 feed = new MockAggregatorV3(8, "RBS / USD", 1e8);
        _registerAndApprove(address(rebase), IAssetRegistry.AssetType.CRYPTO, "RBS", address(feed));
        rebase.mint(alice, 10_000_000 ether);

        (bytes32 id,, BondingCurve c) = _launch(creator, "Rebase Pup", "RBSP", address(rebase));
        _reachGraduation(c);
        rebase.rebaseDown(address(c), 1_000);

        uint256 stateBefore = uint8(c.state());
        uint256 reserve = c.realQuoteReserve();
        uint256 quoteBal = rebase.balanceOf(address(c));
        assertLt(quoteBal, reserve);

        vm.expectRevert();
        c.graduate();
        assertEq(uint8(c.state()), stateBefore);
        assertEq(stateBefore, uint8(IBondingCurve.CurveState.GRADUATING));
        assertEq(uint8(pairRegistry.getPair(id).status), uint8(IPairRegistry.MarketStatus.GRADUATING));
        assertEq(c.realQuoteReserve(), reserve);
        assertEq(pairRegistry.getV4Graduation(id).positionId, 0);
    }

    function test_thirdPartyLpCanRemoveOwnPosition() public {
        _reachGraduation(curve);
        curve.graduate();

        PoolKey memory key = v4lm.derivePoolKey(token, address(nvda));
        IGraduationLocker.Position memory pos = locker.positionOf(pairId);
        nvda.mint(alice, 1_000 ether);
        deal(token, alice, 1_000 ether);
        vm.startPrank(alice);
        IERC20(token).approve(address(lpRouter), type(uint256).max);
        nvda.approve(address(lpRouter), type(uint256).max);
        IPoolManager.ModifyLiquidityParams memory add = IPoolManager.ModifyLiquidityParams({
            tickLower: pos.tickLower, tickUpper: pos.tickUpper, liquidityDelta: int256(1e12), salt: bytes32("alice")
        });
        lpRouter.modify(key, add);
        IPoolManager.ModifyLiquidityParams memory remove = add;
        remove.liquidityDelta = -int256(1e12);
        lpRouter.modify(key, remove);
        vm.stopPrank();

        (uint128 owned,,) = IPoolManager(address(poolManager))
            .getPositionInfo(PoolId.wrap(pos.poolId), address(locker), pos.tickLower, pos.tickUpper, pos.salt);
        assertEq(owned, pos.liquidity);
    }

    function test_hook_thirdPartyRemoveAllowed_lockerRemoveBlocked() public {
        PoolKey memory key = v4lm.derivePoolKey(token, address(nvda));
        IPoolManager.ModifyLiquidityParams memory remove = IPoolManager.ModifyLiquidityParams({
            tickLower: -887220, tickUpper: 887220, liquidityDelta: -1, salt: bytes32(0)
        });
        vm.prank(address(poolManager));
        bytes4 sel = hook.beforeRemoveLiquidity(alice, key, remove, "");
        assertEq(sel, IHooks.beforeRemoveLiquidity.selector);

        vm.prank(address(poolManager));
        vm.expectRevert(PairFiGraduationHook.GraduationLiquidityLocked.selector);
        hook.beforeRemoveLiquidity(address(locker), key, remove, "");
    }

    function test_hook_zeroDeltaPokeAllowed() public {
        _reachGraduation(curve);
        curve.graduate();
        IGraduationLocker.Position memory pos = locker.positionOf(pairId);
        PoolKey memory key = v4lm.derivePoolKey(token, address(nvda));
        IPoolManager.ModifyLiquidityParams memory poke = IPoolManager.ModifyLiquidityParams({
            tickLower: pos.tickLower, tickUpper: pos.tickUpper, liquidityDelta: 0, salt: pos.salt
        });
        vm.prank(address(poolManager));
        bytes4 sel = hook.beforeRemoveLiquidity(address(locker), key, poke, "");
        assertEq(sel, IHooks.beforeRemoveLiquidity.selector);

        IPoolManager.ModifyLiquidityParams memory remove = poke;
        remove.liquidityDelta = -1;
        vm.prank(address(poolManager));
        vm.expectRevert(PairFiGraduationHook.GraduationLiquidityLocked.selector);
        hook.beforeRemoveLiquidity(address(locker), key, remove, "");
    }

    function test_cannotGraduateTwiceViaRegistry() public {
        _reachGraduation(curve);
        curve.graduate();
        vm.prank(address(curve));
        vm.expectRevert();
        pairRegistry.recordV4Graduation(
            pairId,
            IPairRegistry.V4Graduation({
                poolId: bytes32(uint256(1)),
                positionId: 1,
                hook: address(hook),
                locker: address(locker),
                fee: 3000,
                tickSpacing: 60
            })
        );
    }

    function _freshLocker(uint160 tag) internal returns (GraduationLocker localLocker) {
        uint160 flags = uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG);
        address hookAddr = address((tag << 14) | flags);
        localLocker = new GraduationLocker(IPoolManager(address(poolManager)), pairRegistry, hookAddr, 3000, 60);
        _deployHookTagged(tag, address(localLocker));
    }

    function _deployHookTagged(uint160 tag, address initializer_) internal returns (PairFiGraduationHook deployed) {
        uint160 flags = uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG);
        address hookAddr = address((tag << 14) | flags);
        bytes memory args = abi.encode(IPoolManager(address(poolManager)), initializer_);
        deployCodeTo("PairFiGraduationHook.sol:PairFiGraduationHook", args, hookAddr);
        deployed = PairFiGraduationHook(hookAddr);
    }
}
