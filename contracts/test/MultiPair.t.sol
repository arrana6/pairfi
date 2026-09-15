// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {BaseTest} from "./BaseTest.t.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PairFiFactory} from "../src/core/PairFiFactory.sol";
import {BondingCurve} from "../src/bonding/BondingCurve.sol";
import {IPairRegistry} from "../src/interfaces/IPairRegistry.sol";
import {IBondingCurve} from "../src/interfaces/IBondingCurve.sol";
import {FeeManager} from "../src/fees/FeeManager.sol";
import {TreasuryManager} from "../src/fees/TreasuryManager.sol";
import {ProtocolControlled} from "../src/security/ProtocolControlled.sol";

contract MultiPairTest is BaseTest {
    function _seed(address token) internal view returns (uint256) {
        return factory.minSecondarySeedAmount(token);
    }

    function test_primaryLaunch_isFree_andDoesNotMintOnSecondary() public {
        uint256 treasuryBefore = address(treasury).balance;
        (bytes32 primaryId, address token, BondingCurve primary) = _launch(creator, "Alpha", "ABC", address(nvda));
        assertEq(address(treasury).balance, treasuryBefore);
        assertEq(IERC20(token).totalSupply(), TOTAL_SUPPLY);
        assertTrue(pairRegistry.isPrimaryPair(primaryId));
        assertEq(pairRegistry.primaryPairOf(token), primaryId);
        assertEq(pairRegistry.pairCountOf(token), 1);

        _graduateCurve(primary);
        uint256 seed = _seed(token);
        _fundCreatorSeed(token, seed);

        uint256 supplyBefore = IERC20(token).totalSupply();
        (bytes32 secondaryId, BondingCurve secondary) = _launchSecondary(creator, token, address(usdg), seed);

        assertEq(IERC20(token).totalSupply(), supplyBefore);
        assertEq(IERC20(token).totalSupply(), TOTAL_SUPPLY);
        assertEq(secondary.baseToken(), token);
        assertEq(pairRegistry.getPair(primaryId).baseToken, token);
        assertEq(pairRegistry.getPair(secondaryId).baseToken, token);
        assertEq(pairRegistry.getPair(secondaryId).quoteAsset, address(usdg));
        assertFalse(pairRegistry.isPrimaryPair(secondaryId));
        assertEq(pairRegistry.pairCountOf(token), 2);
        assertEq(pairRegistry.pairIdOfTokenAt(token, 0), primaryId);
        assertEq(pairRegistry.pairIdOfTokenAt(token, 1), secondaryId);
        assertTrue(primaryId != secondaryId);
        assertEq(uint8(secondary.state()), uint8(IBondingCurve.CurveState.ACTIVE));
        assertEq(IERC20(token).balanceOf(address(secondary)), seed);
    }

    function test_duplicateQuote_reverts() public {
        (, address token, BondingCurve primary) = _launch(creator, "Alpha", "ABC", address(nvda));
        _graduateCurve(primary);
        uint256 seed = _seed(token);
        _fundCreatorSeed(token, seed);
        vm.startPrank(creator);
        IERC20(token).approve(address(factory), seed);
        vm.expectRevert(abi.encodeWithSelector(PairFiFactory.DuplicatePair.selector, token, address(nvda)));
        factory.launchSecondaryPair(PairFiFactory.SecondaryLaunchParams(token, address(nvda), seed));
        vm.stopPrank();
    }

    function test_secondary_revertsBeforeGraduation() public {
        (bytes32 primaryId, address token,) = _launch(creator, "Alpha", "ABC", address(nvda));
        uint256 seed = _seed(token);
        vm.startPrank(creator);
        IERC20(token).approve(address(factory), seed);
        vm.expectRevert(abi.encodeWithSelector(PairFiFactory.PrimaryNotGraduated.selector, primaryId));
        factory.launchSecondaryPair(PairFiFactory.SecondaryLaunchParams(token, address(usdg), seed));
        vm.stopPrank();
    }

    function test_unauthorizedSecondary_reverts() public {
        (, address token, BondingCurve primary) = _launch(creator, "Alpha", "ABC", address(nvda));
        _graduateCurve(primary);
        uint256 seed = _seed(token);
        vm.prank(alice);
        IERC20(token).transfer(bob, seed);
        vm.startPrank(bob);
        IERC20(token).approve(address(factory), seed);
        vm.expectRevert(PairFiFactory.UnauthorizedSecondaryLaunch.selector);
        factory.launchSecondaryPair(PairFiFactory.SecondaryLaunchParams(token, address(usdg), seed));
        vm.stopPrank();
    }

    function test_assetManager_canLaunchSecondary() public {
        (, address token, BondingCurve primary) = _launch(creator, "Alpha", "ABC", address(nvda));
        _graduateCurve(primary);
        uint256 seed = _seed(token);
        vm.prank(alice);
        IERC20(token).transfer(assetManager, seed);
        vm.startPrank(assetManager);
        IERC20(token).approve(address(factory), seed);
        (bytes32 secondaryId,) = factory.launchSecondaryPair(
            PairFiFactory.SecondaryLaunchParams(token, address(usdg), seed)
        );
        vm.stopPrank();
        assertEq(pairRegistry.getPair(secondaryId).creator, creator);
    }

    function test_notPairFiToken_reverts() public {
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(PairFiFactory.NotPairFiToken.selector, address(nvda)));
        factory.launchSecondaryPair(PairFiFactory.SecondaryLaunchParams(address(nvda), address(usdg), 1));
    }

    function test_seedBelowMinimum_reverts() public {
        (, address token, BondingCurve primary) = _launch(creator, "Alpha", "ABC", address(nvda));
        _graduateCurve(primary);
        uint256 minSeed = _seed(token);
        assertEq(minSeed, 50_000_000 ether); // 5% of 1B and $5k / $100k
        vm.startPrank(creator);
        vm.expectRevert(abi.encodeWithSelector(PairFiFactory.SeedTooSmall.selector, minSeed - 1, minSeed));
        factory.launchSecondaryPair(PairFiFactory.SecondaryLaunchParams(token, address(usdg), minSeed - 1));
        vm.stopPrank();
    }

    function test_seedAtMinimum_works_andGraduationIsNotDust() public {
        (, address token, BondingCurve primary) = _launch(creator, "Alpha", "ABC", address(nvda));
        assertEq(IERC20(token).totalSupply(), TOTAL_SUPPLY);
        _graduateCurve(primary);
        uint256 seed = _seed(token);
        uint256 usd = factory.secondaryGraduationUsd(token, seed);
        assertEq(usd, 5_000 ether);
        assertGe(usd, factory.secondaryMinGraduationUsd());
        _fundCreatorSeed(token, seed);

        uint256 supplyBefore = IERC20(token).totalSupply();
        (bytes32 secondaryId, BondingCurve secondary) = _launchSecondary(creator, token, address(usdg), seed);
        assertEq(IERC20(token).totalSupply(), supplyBefore);
        assertEq(secondary.graduationTarget(), 5_000e6); // $5,000 of 6-decimal USDG at $1
        assertEq(pairRegistry.getPair(secondaryId).quoteAsset, address(usdg));
        assertEq(pairRegistry.getPair(secondaryId).baseToken, token);
    }

    function test_seedAboveMinimum_works() public {
        (, address token, BondingCurve primary) = _launch(creator, "Alpha", "ABC", address(nvda));
        _graduateCurve(primary);
        uint256 seed = _seed(token) + 1_000_000 ether;
        _fundCreatorSeed(token, seed);
        uint256 supplyBefore = IERC20(token).totalSupply();
        (, BondingCurve secondary) = _launchSecondary(creator, token, address(usdg), seed);
        assertEq(IERC20(token).totalSupply(), supplyBefore);
        assertEq(IERC20(token).balanceOf(address(secondary)), seed);
        assertGt(factory.secondaryGraduationUsd(token, seed), factory.secondaryMinGraduationUsd());
    }

    function test_previewCurveForSupply_matchesExecution() public {
        (, address token, BondingCurve primary) = _launch(creator, "Alpha", "ABC", address(nvda));
        _graduateCurve(primary);
        uint256 seed = _seed(token);
        _fundCreatorSeed(token, seed);

        (uint256 gt, uint256 vq, uint256 vt, uint256 cs) =
            factory.previewCurveForSupply(token, address(usdg), seed);
        uint256 usd = factory.secondaryGraduationUsd(token, seed);

        (, BondingCurve secondary) = _launchSecondary(creator, token, address(usdg), seed);
        assertEq(secondary.graduationTarget(), gt);
        assertEq(secondary.virtualQuote0(), vq);
        assertEq(secondary.virtualToken0(), vt);
        assertEq(secondary.curveSupply(), cs);
        assertEq(usd, 5_000 ether);
    }

    function test_previewUsesLiveTotalSupply_notLaunchConfig() public {
        (, address token, BondingCurve primary) = _launch(creator, "Alpha", "ABC", address(nvda));
        _graduateCurve(primary);
        uint256 seed = _seed(token);

        vm.prank(admin);
        factory.setLaunchConfig(PairFiFactory.LaunchConfig(2_000_000_000 ether, GRADUATION_USD, VIRTUAL_QUOTE_BPS));

        (uint256 gt,,,) = factory.previewCurveForSupply(token, address(usdg), seed);
        assertEq(gt, 5_000e6); // live 1B supply, not the 2B launchConfig
    }

    function test_secondaryBootstrap_capsAndRoles() public {
        vm.prank(feeAdmin);
        vm.expectRevert();
        factory.setSecondaryMinSeedBps(1_000);

        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(PairFiFactory.SecondaryBootstrapInvalid.selector, 0, 1)
        );
        factory.setSecondaryMinSeedBps(0);

        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(PairFiFactory.SecondaryBootstrapInvalid.selector, 5_001, 5_000)
        );
        factory.setSecondaryMinSeedBps(5_001);

        vm.prank(admin);
        factory.setSecondaryMinSeedBps(1_000);
        assertEq(factory.secondaryMinSeedBps(), 1_000);

        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(PairFiFactory.SecondaryBootstrapInvalid.selector, 999 ether, 1_000 ether)
        );
        factory.setSecondaryMinGraduationUsd(999 ether);

        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(PairFiFactory.SecondaryBootstrapInvalid.selector, 1_000_001 ether, 1_000_000 ether)
        );
        factory.setSecondaryMinGraduationUsd(1_000_001 ether);

        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(PairFiFactory.SecondaryBootstrapInvalid.selector, 100_001 ether, GRADUATION_USD)
        );
        factory.setSecondaryMinGraduationUsd(100_001 ether);

        vm.prank(feeAdmin);
        vm.expectRevert();
        factory.setSecondaryMinGraduationUsd(10_000 ether);

        vm.prank(admin);
        factory.setSecondaryMinGraduationUsd(10_000 ether);
        assertEq(factory.secondaryMinGraduationUsd(), 10_000 ether);

        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(PairFiFactory.SecondaryBootstrapInvalid.selector, 10_000 ether, 4_000 ether)
        );
        factory.setLaunchConfig(PairFiFactory.LaunchConfig(TOTAL_SUPPLY, 4_000 ether, VIRTUAL_QUOTE_BPS));
    }

    function test_previewCurveForSupply_seedBelowMinimum_reverts() public {
        (, address token, BondingCurve primary) = _launch(creator, "Alpha", "ABC", address(nvda));
        _graduateCurve(primary);
        uint256 minSeed = _seed(token);
        vm.expectRevert(abi.encodeWithSelector(PairFiFactory.SeedTooSmall.selector, minSeed - 1, minSeed));
        factory.previewCurveForSupply(token, address(usdg), minSeed - 1);
    }

    function test_secondaryLaunch_doesNotChangeTradingFees() public {
        (, uint256 creatorBps, uint256 protocolBps) = feeManager.getTradingFee();
        (, address token, BondingCurve primary) = _launch(creator, "Alpha", "ABC", address(nvda));
        _graduateCurve(primary);
        uint256 seed = _seed(token);
        _fundCreatorSeed(token, seed);
        _launchSecondary(creator, token, address(usdg), seed);
        (uint256 total, uint256 creatorAfter, uint256 protocolAfter) = feeManager.getTradingFee();
        assertEq(creatorAfter, creatorBps);
        assertEq(protocolAfter, protocolBps);
        assertEq(total, creatorBps + protocolBps);
        assertEq(feeManager.launchFee(), 0);
        assertLe(total, feeManager.MAX_TRADING_FEE_BPS());
    }

    function test_activationFee_goes100PercentToTreasury() public {
        vm.prank(feeAdmin);
        feeManager.setSecondaryPairActivationFeeUsd(1 ether); // $1

        (, address token, BondingCurve primary) = _launch(creator, "Alpha", "ABC", address(nvda));
        _graduateCurve(primary);
        uint256 seed = _seed(token);
        _fundCreatorSeed(token, seed);
        usdg.mint(creator, 10_000e6);

        uint256 fee = factory.quoteSecondaryActivationFee(address(usdg));
        assertEq(fee, 1e6); // $1 of 6-decimal USDG
        uint256 treasuryBefore = usdg.balanceOf(address(treasury));

        vm.startPrank(creator);
        IERC20(token).approve(address(factory), seed);
        usdg.approve(address(factory), fee);
        factory.launchSecondaryPair(PairFiFactory.SecondaryLaunchParams(token, address(usdg), seed));
        vm.stopPrank();

        assertEq(usdg.balanceOf(address(treasury)), treasuryBefore + fee);
    }

    function test_activationFee_revertsWhenQuoteOracleStale() public {
        vm.prank(feeAdmin);
        feeManager.setSecondaryPairActivationFeeUsd(1 ether);

        (, address token, BondingCurve primary) = _launch(creator, "Alpha", "ABC", address(nvda));
        _graduateCurve(primary);
        uint256 seed = _seed(token);
        _fundCreatorSeed(token, seed);

        usdgFeed.setUpdatedAt(1);
        vm.warp(block.timestamp + 1 days + 1);

        vm.startPrank(creator);
        IERC20(token).approve(address(factory), seed);
        vm.expectRevert(
            abi.encodeWithSelector(PairFiFactory.QuoteOracleUnavailable.selector, address(usdg))
        );
        factory.launchSecondaryPair(PairFiFactory.SecondaryLaunchParams(token, address(usdg), seed));
        vm.stopPrank();
    }

    function test_activationFee_capEnforced() public {
        vm.prank(feeAdmin);
        vm.expectRevert(
            abi.encodeWithSelector(FeeManager.FeeExceedsMax.selector, 10_001 ether, 10_000 ether)
        );
        feeManager.setSecondaryPairActivationFeeUsd(10_001 ether);
    }

    function test_creatorAndProtocolFees_accrueSeparatelyPerMarket() public {
        (, address token, BondingCurve primary) = _launch(creator, "Alpha", "ABC", address(nvda));
        _buy(primary, alice, 10 ether);
        uint256 primaryCreator = primary.creatorFeesAccrued();
        uint256 primaryProtocol = primary.protocolFeesAccrued();
        assertGt(primaryCreator, 0);
        assertGt(primaryProtocol, 0);
        assertEq(primaryCreator + primaryProtocol, 10 ether / 100);

        _graduateCurve(primary);
        uint256 seed = _seed(token);
        _fundCreatorSeed(token, seed);
        (, BondingCurve secondary) = _launchSecondary(creator, token, address(usdg), seed);

        usdg.mint(alice, 1_000_000e6);
        _buy(secondary, alice, 10_000e6);
        assertGt(secondary.creatorFeesAccrued(), 0);
        assertGt(secondary.protocolFeesAccrued(), 0);
        assertEq(secondary.creator(), creator);

        uint256 claimable = secondary.creatorFeesAccrued();
        uint256 creatorUsdgBefore = usdg.balanceOf(creator);
        vm.prank(creator);
        secondary.claimCreatorFees();
        assertEq(usdg.balanceOf(creator), creatorUsdgBefore + claimable);
        assertEq(secondary.creatorFeesAccrued(), 0);

        uint256 proto = secondary.protocolFeesAccrued();
        uint256 treasuryBefore = usdg.balanceOf(address(treasury));
        secondary.sweepProtocolFees();
        assertEq(usdg.balanceOf(address(treasury)), treasuryBefore + proto);

        // primary claimables were independent (graduation may have left them on the primary curve)
        assertEq(primary.creator(), creator);
    }

    function test_reverseQuoteOrder_launchUsdgThenWethEquivalent() public {
        (, address token, BondingCurve primary) = _launch(creator, "Delta", "DEF", address(usdg));
        _graduateCurve(primary);
        uint256 seed = _seed(token);
        _fundCreatorSeed(token, seed);
        (bytes32 secondaryId, BondingCurve secondary) = _launchSecondary(creator, token, address(nvda), seed);
        assertEq(pairRegistry.getPair(secondaryId).quoteAsset, address(nvda));
        assertEq(secondary.baseToken(), token);
        assertEq(IERC20(token).totalSupply(), TOTAL_SUPPLY);
    }

    function test_sameSymbol_twoCreators_stillDistinctTokens() public {
        (bytes32 a, address tokenA,) = _launch(creator, "AI Dog", "AIDOG", address(nvda));
        (bytes32 b, address tokenB,) = _launch(alice, "AI Dog", "AIDOG", address(nvda));
        assertTrue(a != b);
        assertTrue(tokenA != tokenB);
        assertEq(pairRegistry.pairCountOf(tokenA), 1);
        assertEq(pairRegistry.pairCountOf(tokenB), 1);
    }

    function test_superAdmin_grantAndRevoke_treasuryRole() public {
        address extra = makeAddr("treasuryTwo");
        bytes32 role = access.TREASURY_MANAGER_ROLE();
        assertFalse(access.hasRole(role, extra));
        vm.prank(admin);
        access.grantRole(role, extra);
        assertTrue(access.hasRole(role, extra));
        assertEq(access.getRoleMemberCount(role), 2);

        nvda.mint(address(treasury), 5 ether);
        vm.prank(extra);
        treasury.withdrawERC20(address(nvda), extra, 1 ether, "ops");
        assertEq(nvda.balanceOf(extra), 1 ether);

        vm.prank(admin);
        access.revokeRole(role, extra);
        assertFalse(access.hasRole(role, extra));
        vm.prank(extra);
        vm.expectRevert();
        treasury.withdrawERC20(address(nvda), extra, 1 ether, "ops");
    }

    function test_treasuryAdmin_cannotGrantRoles() public {
        bytes32 role = access.TREASURY_MANAGER_ROLE();
        vm.prank(treasuryAdmin);
        vm.expectRevert();
        access.grantRole(role, bob);
    }

    function test_unauthorizedWithdrawal_reverts() public {
        nvda.mint(address(treasury), 10 ether);
        vm.prank(alice);
        vm.expectRevert();
        treasury.withdrawERC20(address(nvda), alice, 1 ether, "steal");

        vm.prank(admin);
        vm.expectRevert();
        treasury.withdrawERC20(address(nvda), admin, 1 ether, "no treasury role");
    }

    function test_destinationAllowlist() public {
        nvda.mint(address(treasury), 10 ether);
        vm.prank(admin);
        treasury.setDestinationAllowlistEnabled(true);

        vm.prank(treasuryAdmin);
        vm.expectRevert(abi.encodeWithSelector(TreasuryManager.DestinationNotApproved.selector, bob));
        treasury.withdrawERC20(address(nvda), bob, 1 ether, "ops");

        vm.prank(admin);
        treasury.setApprovedWithdrawalDestination(bob, true);
        vm.prank(treasuryAdmin);
        treasury.withdrawERC20(address(nvda), bob, 1 ether, "ops");
        assertEq(nvda.balanceOf(bob), 10_000_001 ether);
    }

    function test_feeManagerRole_requiredForActivationFee() public {
        bytes32 role = access.FEE_MANAGER_ROLE();
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProtocolControlled.Unauthorized.selector, role, admin));
        feeManager.setSecondaryPairActivationFeeUsd(2 ether);
    }

    function _fundCreatorSeed(address token, uint256 amount) internal {
        vm.prank(alice);
        IERC20(token).transfer(creator, amount);
    }

    function _launchSecondary(address who, address token, address quote, uint256 seed)
        internal
        returns (bytes32 pairId, BondingCurve curve)
    {
        vm.startPrank(who);
        IERC20(token).approve(address(factory), seed);
        (bytes32 id, address c) =
            factory.launchSecondaryPair(PairFiFactory.SecondaryLaunchParams(token, quote, seed));
        vm.stopPrank();
        return (id, BondingCurve(c));
    }
}
