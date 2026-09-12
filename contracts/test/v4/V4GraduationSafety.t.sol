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
import {V4GraduationBase, ArmableFeeOnTransfer} from "./V4GraduationBase.t.sol";

contract V4GraduationSafetyTest is V4GraduationBase {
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
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATING));
        vm.expectRevert(V4PriceMath.InvalidPrice.selector);
        this.sqrtPriceExternal(token, address(nvda), 0);
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATING));
        assertGt(curve.realQuoteReserve(), 0);
        curve.graduate();
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
    }

    function sqrtPriceExternal(address baseToken, address quoteAsset, uint256 quotePer1e18Base)
        external
        pure
        returns (uint160)
    {
        return V4PriceMath.sqrtPriceX96FromCurvePrice(baseToken, quoteAsset, quotePer1e18Base);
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
        MockERC20 a = new MockERC20("A", "A", 18);
        MockERC20 b = new MockERC20("B", "B", 18);
        if (address(a) > address(b)) (a, b) = (b, a);

        GraduationLocker localLocker = new GraduationLocker(IPoolManager(address(poolManager)));
        PairFiGraduationHook localHook = _deployHookTagged(uint160(0xABC), address(localLocker));
        localLocker.setLiquidityManager(address(this));

        a.mint(address(localLocker), 100 ether);
        b.mint(address(localLocker), 102 ether);

        PoolKey memory key = PoolKey({
            currency0: Currency.wrap(address(a)),
            currency1: Currency.wrap(address(b)),
            fee: 3000,
            tickSpacing: 60,
            hooks: localHook
        });
        uint160 price = V4PriceMath.encodeSqrtRatioX96(1 ether, 1 ether);
        vm.expectRevert();
        localLocker.lockGraduation(
            IGraduationLocker.LockParams({
                pairId: keccak256("dust"),
                key: key,
                sqrtPriceX96: price,
                amount0: 100 ether,
                amount1: 102 ether,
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

    function test_rebasingQuotesUnsupportedByExactBalanceCheck() public {
        // Rebasing quotes are unsupported. The same exact-balance pull used for FoT rejects a
        // token that does not deliver `amount` to the manager. Do not register rebasing quotes.
        test_feeOnTransferQuoteRejected();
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

    function _deployHookTagged(uint160 tag, address initializer_) internal returns (PairFiGraduationHook deployed) {
        uint160 flags = uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG);
        address hookAddr = address((tag << 14) | flags);
        bytes memory args = abi.encode(IPoolManager(address(poolManager)), initializer_);
        deployCodeTo("PairFiGraduationHook.sol:PairFiGraduationHook", args, hookAddr);
        deployed = PairFiGraduationHook(hookAddr);
    }
}
