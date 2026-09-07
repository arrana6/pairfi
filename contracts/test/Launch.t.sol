// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {BaseTest} from "./BaseTest.t.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PairFiFactory} from "../src/core/PairFiFactory.sol";
import {PairRegistry} from "../src/core/PairRegistry.sol";
import {TokenFactory} from "../src/tokens/TokenFactory.sol";
import {PairFiToken} from "../src/tokens/PairFiToken.sol";
import {BondingCurve} from "../src/bonding/BondingCurve.sol";
import {IPairRegistry} from "../src/interfaces/IPairRegistry.sol";
import {IBondingCurve} from "../src/interfaces/IBondingCurve.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";

contract LaunchTest is BaseTest {
    function test_launch_createsTokenCurveAndPair() public {
        (bytes32 pairId, address token, BondingCurve curve) = _launch(creator, "AI Dog", "AIDOG", address(nvda));

        assertTrue(tokenFactory.isPairFiToken(token));
        assertEq(tokenFactory.creatorOf(token), creator);
        assertEq(PairFiToken(token).creator(), creator);
        assertEq(PairFiToken(token).name(), "AI Dog");
        assertEq(PairFiToken(token).symbol(), "AIDOG");
        assertEq(IERC20(token).totalSupply(), TOTAL_SUPPLY);
        assertEq(IERC20(token).balanceOf(address(curve)), TOTAL_SUPPLY);

        IPairRegistry.Pair memory p = pairRegistry.getPair(pairId);
        assertEq(p.baseToken, token);
        assertEq(p.quoteAsset, address(nvda));
        assertEq(p.bondingCurve, address(curve));
        assertEq(p.creator, creator);
        assertEq(uint8(p.status), uint8(IPairRegistry.MarketStatus.ACTIVE_CURVE));
        assertTrue(pairRegistry.isRegisteredCurve(address(curve)));
        assertEq(pairRegistry.pairCount(), 1);

        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.ACTIVE));
        assertEq(curve.pairId(), pairId);
        assertEq(curve.creator(), creator);
    }

    function test_launch_curveParametersMatchGraduationMath() public {
        (,, BondingCurve curve) = _launch(creator, "AI Dog", "AIDOG", address(nvda));

        // $100k at $180/NVDA = 555.55 NVDA
        uint256 expectedTarget = (GRADUATION_USD * 1e18) / 180e18;
        assertEq(curve.graduationTarget(), expectedTarget);
        assertEq(curve.virtualQuote0(), (expectedTarget * VIRTUAL_QUOTE_BPS) / 10_000);

        uint256 S = curve.curveSupply();
        uint256 L = TOTAL_SUPPLY - S;
        uint256 vQ0 = curve.virtualQuote0();
        uint256 Q = curve.graduationTarget();
        // AMM opening price (Q / L) equals final curve price ((vQ0 + Q) / (vT0 - S))
        uint256 ammPrice = (Q * 1e18) / L;
        uint256 finalCurvePrice = ((vQ0 + Q) * 1e18) / (curve.virtualToken0() - S);
        assertApproxEqRel(ammPrice, finalCurvePrice, 1e12);
    }

    function test_launch_worksWithSixDecimalQuote() public {
        (,, BondingCurve curve) = _launch(creator, "Cat", "CAT", address(usdg));
        assertEq(curve.graduationTarget(), 100_000e6);
    }

    function test_launch_rejectsInactiveQuote() public {
        MockERC20 rogue = new MockERC20("Rogue", "RGE", 18);
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(PairFiFactory.QuoteAssetNotActive.selector, address(rogue)));
        factory.launch(PairFiFactory.LaunchParams("X", "XX", address(rogue), ""));
    }

    function test_launch_rejectsPausedQuote() public {
        vm.prank(riskManager);
        assetRegistry.pauseAsset(address(nvda), "review");
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(PairFiFactory.QuoteAssetNotActive.selector, address(nvda)));
        factory.launch(PairFiFactory.LaunchParams("X", "XX", address(nvda), ""));
    }

    function test_launch_rejectsStaleOracle() public {
        vm.warp(block.timestamp + 2 days);
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(PairFiFactory.QuoteOracleUnavailable.selector, address(nvda)));
        factory.launch(PairFiFactory.LaunchParams("X", "XX", address(nvda), ""));
    }

    function test_launch_rejectsHaltedOracle() public {
        nvdaFeed.setAnswer(0);
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(PairFiFactory.QuoteOracleUnavailable.selector, address(nvda)));
        factory.launch(PairFiFactory.LaunchParams("X", "XX", address(nvda), ""));
    }

    function test_launch_blockedWhenLaunchesPaused() public {
        vm.prank(emergency);
        emergencyManager.pauseLaunches();
        vm.prank(creator);
        vm.expectRevert(PairFiFactory.LaunchesPaused.selector);
        factory.launch(PairFiFactory.LaunchParams("X", "XX", address(nvda), ""));
    }

    function test_launch_validatesSymbol() public {
        vm.startPrank(creator);
        vm.expectRevert(TokenFactory.InvalidSymbol.selector);
        factory.launch(PairFiFactory.LaunchParams("X", "ai dog", address(nvda), ""));
        vm.expectRevert(TokenFactory.InvalidSymbol.selector);
        factory.launch(PairFiFactory.LaunchParams("X", "A", address(nvda), ""));
        vm.expectRevert(TokenFactory.InvalidName.selector);
        factory.launch(PairFiFactory.LaunchParams("", "AIDOG", address(nvda), ""));
        vm.stopPrank();
    }

    function test_launch_collectsLaunchFee() public {
        vm.prank(feeAdmin);
        feeManager.setLaunchFee(0.01 ether);
        vm.deal(creator, 1 ether);

        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(PairFiFactory.IncorrectLaunchFee.selector, 0.01 ether, 0));
        factory.launch(PairFiFactory.LaunchParams("X", "XX", address(nvda), ""));

        vm.prank(creator);
        factory.launch{value: 0.01 ether}(PairFiFactory.LaunchParams("X", "XX", address(nvda), ""));
        assertEq(address(treasury).balance, 0.01 ether);
    }

    function test_tokenFactory_onlyLaunchFactory() public {
        vm.prank(alice);
        vm.expectRevert(TokenFactory.OnlyLaunchFactory.selector);
        tokenFactory.createToken("X", "XX", 1e24, alice, alice);
    }

    function test_pairRegistry_onlyFactoryRegisters() public {
        vm.prank(alice);
        vm.expectRevert(PairRegistry.OnlyFactory.selector);
        pairRegistry.registerPair(address(1), address(2), address(3), alice);
    }

    function test_sameSymbolProducesDistinctMarkets() public {
        (bytes32 a,,) = _launch(creator, "AI Dog", "AIDOG", address(nvda));
        (bytes32 b,,) = _launch(alice, "AI Dog", "AIDOG", address(nvda));
        assertTrue(a != b);
        assertEq(pairRegistry.pairCount(), 2);
    }
}
