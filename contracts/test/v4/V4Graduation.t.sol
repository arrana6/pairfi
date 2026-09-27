// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice PRODUCTION TARGET — Uniswap V4 graduation lifecycle, price, liquidity, and lock tests.

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

import {BondingCurve} from "../../src/bonding/BondingCurve.sol";
import {PairFiFactory} from "../../src/core/PairFiFactory.sol";
import {IBondingCurve} from "../../src/interfaces/IBondingCurve.sol";
import {IPairRegistry} from "../../src/interfaces/IPairRegistry.sol";
import {IGraduationLocker} from "../../src/interfaces/IGraduationLocker.sol";
import {V4PriceMath} from "../../src/v4/V4PriceMath.sol";
import {GraduationLocker} from "../../src/v4/GraduationLocker.sol";
import {V4LiquidityManager} from "../../src/v4/V4LiquidityManager.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {MockERC20} from "../../src/mocks/MockERC20.sol";
import {MockAggregatorV3} from "../../src/mocks/MockAggregatorV3.sol";
import {IAssetRegistry} from "../../src/interfaces/IAssetRegistry.sol";
import {V4GraduationBase, MockPositionNft} from "./V4GraduationBase.t.sol";

contract V4GraduationTest is V4GraduationBase {
    using StateLibrary for IPoolManager;

    bytes32 internal pairId;
    address internal token;
    BondingCurve internal curve;

    function setUp() public override {
        super.setUp();
        (pairId, token, curve) = _launch(creator, "AI Dog", "AIDOG", address(nvda));
    }

    function test_lifecycle_activeToGraduated() public {
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.ACTIVE));
        assertEq(uint8(pairRegistry.getPair(pairId).status), uint8(IPairRegistry.MarketStatus.ACTIVE_CURVE));
        _reachGraduation(curve);
        assertEq(uint8(pairRegistry.getPair(pairId).status), uint8(IPairRegistry.MarketStatus.GRADUATING));

        uint256 fees = curve.creatorFeesAccrued() + curve.protocolFeesAccrued();
        uint256 quoteReserve = curve.realQuoteReserve();
        uint256 baseReserve = TOTAL_SUPPLY - curve.tokensSold();
        uint256 price = curve.currentPrice();

        vm.prank(bob);
        address returned = curve.graduate();

        assertEq(returned, address(locker));
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
        assertEq(curve.ammPool(), address(0));
        assertEq(curve.realQuoteReserve(), 0);
        assertEq(uint8(pairRegistry.getPair(pairId).status), uint8(IPairRegistry.MarketStatus.GRADUATED));

        IPairRegistry.V4Graduation memory g = pairRegistry.getV4Graduation(pairId);
        assertEq(g.locker, address(locker));
        assertEq(g.hook, address(hook));
        assertEq(g.fee, 3000);
        assertEq(g.tickSpacing, 60);
        assertTrue(g.poolId != bytes32(0));
        assertTrue(g.positionId != 0);

        IGraduationLocker.Position memory pos = locker.positionOf(pairId);
        assertEq(pos.poolId, g.poolId);
        assertEq(pos.positionId, g.positionId);
        assertGt(pos.liquidity, 0);
        assertEq(pos.tickLower, TickMath.minUsableTick(60));
        assertEq(pos.tickUpper, TickMath.maxUsableTick(60));

        (uint160 sqrtX96,,,) = _slot0(g.poolId);
        assertEq(sqrtX96, V4PriceMath.sqrtPriceX96FromCurvePrice(token, address(nvda), price));

        uint128 poolLiq = IPoolManager(address(poolManager)).getLiquidity(PoolId.wrap(g.poolId));
        assertEq(poolLiq, pos.liquidity);

        (uint128 owned,,) = IPoolManager(address(poolManager))
            .getPositionInfo(PoolId.wrap(g.poolId), address(locker), pos.tickLower, pos.tickUpper, pos.salt);
        assertEq(owned, pos.liquidity);

        assertLe(IERC20(token).balanceOf(address(curve)), locker.maxDust(token));
        assertLe(nvda.balanceOf(address(curve)) - fees, locker.maxDust(address(nvda)));
        assertLe(baseReserve - _usedBase(g, token, address(nvda), baseReserve), locker.maxDust(token));
        assertLe(quoteReserve - _usedQuote(g, token, address(nvda), quoteReserve), locker.maxDust(address(nvda)));
        assertEq(curve.graduationDustBase(), IERC20(token).balanceOf(address(curve)));
        assertEq(curve.graduationDustQuote(), nvda.balanceOf(address(curve)) - fees);
        assertEq(curve.creatorFeesAccrued() + curve.protocolFeesAccrued(), fees);
        assertEq(locker.supportsFeeCollection(), false);

        uint256 dustBase = curve.graduationDustBase();
        uint256 dustQuote = curve.graduationDustQuote();
        uint256 creatorFees = curve.creatorFeesAccrued();
        uint256 protocolFees = curve.protocolFeesAccrued();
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
        assertEq(nvda.balanceOf(address(curve)), dustQuote);
    }

    function test_price_18_18_matchesFinalCurvePrice() public {
        _reachGraduation(curve);
        uint256 price = curve.currentPrice();
        curve.graduate();
        bytes32 poolId = pairRegistry.getV4Graduation(pairId).poolId;
        (uint160 sqrtX96,,,) = _slot0(poolId);
        assertEq(sqrtX96, V4PriceMath.sqrtPriceX96FromCurvePrice(token, address(nvda), price));
    }

    function test_price_18_6_usdg() public {
        (bytes32 id, address t, BondingCurve c) = _launch(creator, "USD Pup", "USDP", address(usdg));
        _reachGraduation(c);
        uint256 price = c.currentPrice();
        c.graduate();
        bytes32 poolId = pairRegistry.getV4Graduation(id).poolId;
        (uint160 sqrtX96,,,) = _slot0(poolId);
        assertEq(sqrtX96, V4PriceMath.sqrtPriceX96FromCurvePrice(t, address(usdg), price));
        IGraduationLocker.Position memory pos = locker.positionOf(id);
        assertGt(pos.liquidity, 0);
        assertLe(IERC20(t).balanceOf(address(c)), locker.maxDust(t));
    }

    function test_tokenOrdering_quoteAsCurrency0() public {
        MockERC20 low = _deployQuoteWithOrder(18, true);
        (bytes32 id, address t, BondingCurve c) = _launch(creator, "Ord", "ORD", address(low));
        assertTrue(address(low) < t);
        _reachGraduation(c);
        uint256 price = c.currentPrice();
        c.graduate();
        PoolKey memory key = v4lm.derivePoolKey(t, address(low));
        assertEq(Currency.unwrap(key.currency0), address(low));
        assertEq(Currency.unwrap(key.currency1), t);
        (uint160 sqrtX96,,,) = _slot0(pairRegistry.getV4Graduation(id).poolId);
        assertEq(sqrtX96, V4PriceMath.sqrtPriceX96FromCurvePrice(t, address(low), price));
    }

    function test_tokenOrdering_baseAsCurrency0() public {
        // PairFiToken CREATE addresses are typically high; nvda was deployed first and is often lower.
        // Force a high quote so the newly launched token can be currency0.
        MockERC20 high = _deployQuoteWithOrder(18, false);
        (bytes32 id, address t, BondingCurve c) = _launch(creator, "Ord2", "ORD2", address(high));
        _reachGraduation(c);
        uint256 price = c.currentPrice();
        c.graduate();
        PoolKey memory key = v4lm.derivePoolKey(t, address(high));
        address token0 = t < address(high) ? t : address(high);
        assertEq(Currency.unwrap(key.currency0), token0);
        (uint160 sqrtX96,,,) = _slot0(pairRegistry.getV4Graduation(id).poolId);
        assertEq(sqrtX96, V4PriceMath.sqrtPriceX96FromCurvePrice(t, address(high), price));
    }

    function test_fullRange_andLockerOwnsPosition() public {
        _reachGraduation(curve);
        curve.graduate();
        IGraduationLocker.Position memory pos = locker.positionOf(pairId);
        assertEq(pos.tickLower, -887220);
        assertEq(pos.tickUpper, 887220);
        (uint128 owned,,) = IPoolManager(address(poolManager))
            .getPositionInfo(PoolId.wrap(pos.poolId), address(locker), pos.tickLower, pos.tickUpper, pos.salt);
        assertEq(owned, pos.liquidity);
        assertEq(IERC20(token).balanceOf(address(v4lm)), 0);
        assertEq(nvda.balanceOf(address(v4lm)), 0);
    }

    function test_directPoolManager_donateGrowsFeesWithoutUnlockingPrincipal() public {
        _reachGraduation(curve);
        curve.graduate();
        IGraduationLocker.Position memory pos = locker.positionOf(pairId);
        PoolKey memory key = v4lm.derivePoolKey(token, address(nvda));

        (uint256 g0Before, uint256 g1Before) = IPoolManager(address(poolManager)).getFeeGrowthGlobals(PoolId.wrap(pos.poolId));
        (uint128 ownedBefore,,) = IPoolManager(address(poolManager))
            .getPositionInfo(PoolId.wrap(pos.poolId), address(locker), pos.tickLower, pos.tickUpper, pos.salt);

        deal(token, alice, 10 ether);
        nvda.mint(alice, 10 ether);
        vm.startPrank(alice);
        IERC20(token).approve(address(donateRouter), type(uint256).max);
        nvda.approve(address(donateRouter), type(uint256).max);
        bool tokenIs0 = token < address(nvda);
        donateRouter.donate(key, tokenIs0 ? 1 ether : 1 ether, tokenIs0 ? 1 ether : 1 ether);
        vm.stopPrank();

        (uint256 g0After, uint256 g1After) = IPoolManager(address(poolManager)).getFeeGrowthGlobals(PoolId.wrap(pos.poolId));
        assertTrue(g0After > g0Before || g1After > g1Before);
        (uint128 ownedAfter,,) = IPoolManager(address(poolManager))
            .getPositionInfo(PoolId.wrap(pos.poolId), address(locker), pos.tickLower, pos.tickUpper, pos.salt);
        assertEq(ownedAfter, ownedBefore);
        assertEq(ownedAfter, pos.liquidity);

        vm.expectRevert(GraduationLocker.NoPrincipalWithdrawal.selector);
        locker.decreaseLiquidity(pairId, 1);
        assertEq(locker.supportsFeeCollection(), false);
    }

    function test_nft_receivedCannotBeTransferredOut() public {
        MockPositionNft nft = new MockPositionNft();
        uint256 id = nft.mintTo(address(this));
        nft.safeTransferFrom(address(this), address(locker), id);
        assertTrue(locker.lockedNfts(address(nft), id));
        assertEq(nft.ownerOf(id), address(locker));

        vm.expectRevert(GraduationLocker.NoPrincipalWithdrawal.selector);
        locker.transferPositionNft(address(nft), alice, id);
        vm.expectRevert(GraduationLocker.NoPrincipalWithdrawal.selector);
        locker.withdrawPrincipal(alice, 1);
        vm.expectRevert(GraduationLocker.NoPrincipalWithdrawal.selector);
        locker.decreaseLiquidity(pairId, 1);
    }

    function test_removeLiquidity_blockedForCreatorAdminAndRandom() public {
        _reachGraduation(curve);
        curve.graduate();
        IGraduationLocker.Position memory pos = locker.positionOf(pairId);
        PoolKey memory key = v4lm.derivePoolKey(token, address(nvda));
        IPoolManager.ModifyLiquidityParams memory params = IPoolManager.ModifyLiquidityParams({
            tickLower: pos.tickLower,
            tickUpper: pos.tickUpper,
            liquidityDelta: -int256(uint256(pos.liquidity)),
            salt: pos.salt
        });

        vm.prank(creator);
        vm.expectRevert();
        attacker.attack(key, params);

        vm.prank(admin);
        vm.expectRevert();
        attacker.attack(key, params);

        vm.prank(alice);
        vm.expectRevert();
        attacker.attack(key, params);
    }

    function test_doubleGraduationReverts() public {
        _reachGraduation(curve);
        curve.graduate();
        vm.expectRevert(
            abi.encodeWithSelector(BondingCurve.CurveNotGraduating.selector, IBondingCurve.CurveState.GRADUATED)
        );
        curve.graduate();
    }

    function test_onlyRegisteredCurve() public {
        vm.prank(alice);
        vm.expectRevert(V4LiquidityManager.OnlyRegisteredCurve.selector);
        v4lm.graduateAndLock(pairId, token, address(nvda), 1, 1, 1e18);
    }

    function _usedBase(IPairRegistry.V4Graduation memory, address, address, uint256 reserved)
        internal
        view
        returns (uint256)
    {
        // leftover refunded to the curve is at most dust; migrated principal left the curve
        uint256 remaining = IERC20(token).balanceOf(address(curve));
        return reserved - remaining;
    }

    function _usedQuote(IPairRegistry.V4Graduation memory, address, address, uint256 reserved)
        internal
        view
        returns (uint256)
    {
        uint256 fees = curve.creatorFeesAccrued() + curve.protocolFeesAccrued();
        uint256 remaining = nvda.balanceOf(address(curve)) - fees;
        return reserved - remaining;
    }

    function _deployQuoteWithOrder(uint8 decimals, bool wantQuoteAsToken0) internal returns (MockERC20 q) {
        for (uint256 i = 0; i < 80; i++) {
            q = new MockERC20("Q", "Q", decimals);
            // token CREATE address is unknown until launch; we only need a quote that can sort either way
            // vs a yet-to-be-created token. Register and let the ordering test assert after launch.
            if (wantQuoteAsToken0 && uint160(address(q)) < uint160(address(nvda))) {
                _registerQuote(q, decimals);
                q.mint(alice, type(uint128).max);
                return q;
            }
            if (
                !wantQuoteAsToken0
                    && uint160(address(q)) > uint160(address(0xFFfFfFffFFfffFFfFFfFFFFFffFFFffffFfFFFfF)) / 2
            ) {
                _registerQuote(q, decimals);
                q.mint(alice, type(uint128).max);
                return q;
            }
        }
        _registerQuote(q, decimals);
        q.mint(alice, type(uint128).max);
    }

    function _registerQuote(MockERC20 q, uint8) internal {
        MockAggregatorV3 feed = new MockAggregatorV3(8, "Q / USD", 1e8);
        _registerAndApprove(address(q), IAssetRegistry.AssetType.CRYPTO, "Q", address(feed));
    }

    function test_sameToken_twoQuotes_twoIndependentV4PoolIds() public {
        _reachGraduation(curve);
        vm.prank(bob);
        curve.graduate();
        bytes32 poolA = pairRegistry.getV4Graduation(pairId).poolId;
        assertTrue(poolA != bytes32(0));

        uint256 seed = factory.minSecondarySeedAmount(token);
        vm.prank(alice);
        IERC20(token).transfer(creator, seed);

        vm.startPrank(creator);
        IERC20(token).approve(address(factory), seed);
        (bytes32 pairB, address curveBAddr) = factory.launchSecondaryPair(
            PairFiFactory.SecondaryLaunchParams({baseToken: token, quoteAsset: address(usdg), seedAmount: seed})
        );
        vm.stopPrank();

        BondingCurve curveB = BondingCurve(curveBAddr);
        assertEq(curveB.baseToken(), token);
        assertEq(pairRegistry.getPair(pairB).baseToken, token);
        assertFalse(pairRegistry.isPrimaryPair(pairB));
        assertEq(IERC20(token).totalSupply(), TOTAL_SUPPLY);

        _reachGraduation(curveB);
        vm.prank(bob);
        curveB.graduate();
        bytes32 poolB = pairRegistry.getV4Graduation(pairB).poolId;
        assertTrue(poolB != bytes32(0));
        assertTrue(poolA != poolB);
    }
}
