// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {BaseTest} from "./BaseTest.t.sol";
import {FeeManager} from "../src/fees/FeeManager.sol";
import {IFeeManager} from "../src/interfaces/IFeeManager.sol";
import {TreasuryManager} from "../src/fees/TreasuryManager.sol";
import {EmergencyManager} from "../src/security/EmergencyManager.sol";
import {ProtocolControlled} from "../src/security/ProtocolControlled.sol";
import {PairFiFactory} from "../src/core/PairFiFactory.sol";
import {IOracleAdapter} from "../src/interfaces/IOracleAdapter.sol";
import {OracleAdapter} from "../src/oracle/OracleAdapter.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

contract GovernanceTest is BaseTest {
    // ------------------------------------------------------------- FeeManager

    function test_fee_deployDefaults_30_95_freeLaunch_oneUsdActivation() public {
        FeeManager fm = new FeeManager(address(access), 30, 95, 0, 1 ether);
        (uint256 total, uint256 c, uint256 p) = fm.getTradingFee();
        assertEq(c, 30);
        assertEq(p, 95);
        assertEq(total, 125);
        assertEq(fm.launchFee(), 0);
        assertEq(fm.secondaryPairActivationFeeUsd(), 1 ether);
        assertEq(fm.MAX_TRADING_FEE_BPS(), 300);
        assertEq(fm.MAX_LAUNCH_FEE(), 0.5 ether);
        assertEq(fm.MAX_SECONDARY_PAIR_ACTIVATION_FEE_USD(), 10_000 ether);
    }

    function test_fee_setTradingFee_emitsAndApplies() public {
        bytes32 feeType = feeManager.FEE_TYPE_CREATOR();
        vm.expectEmit(true, false, false, true);
        emit IFeeManager.FeeChanged(feeType, 50, 25, feeAdmin);
        vm.prank(feeAdmin);
        feeManager.setTradingFee(25, 75);
        (uint256 total, uint256 c, uint256 p) = feeManager.getTradingFee();
        assertEq(total, 100);
        assertEq(c, 25);
        assertEq(p, 75);
    }

    function test_fee_capEnforced() public {
        vm.prank(feeAdmin);
        vm.expectRevert(abi.encodeWithSelector(FeeManager.FeeExceedsMax.selector, 301, 300));
        feeManager.setTradingFee(200, 101);

        vm.prank(feeAdmin);
        vm.expectRevert(abi.encodeWithSelector(FeeManager.FeeExceedsMax.selector, 1 ether, 0.5 ether));
        feeManager.setLaunchFee(1 ether);
    }

    function test_fee_superAdminCannotBypassRole() public {
        // roles are explicit: even DEFAULT_ADMIN needs FEE_MANAGER_ROLE to change fees
        bytes32 role = access.FEE_MANAGER_ROLE();
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProtocolControlled.Unauthorized.selector, role, admin));
        feeManager.setTradingFee(10, 10);
    }

    function testFuzz_fee_neverExceedsMax(uint16 c, uint16 p) public {
        uint256 max = feeManager.MAX_TRADING_FEE_BPS();
        if (uint256(c) + uint256(p) > max) {
            vm.prank(feeAdmin);
            vm.expectRevert();
            feeManager.setTradingFee(c, p);
        } else {
            vm.prank(feeAdmin);
            feeManager.setTradingFee(c, p);
            (uint256 total,,) = feeManager.getTradingFee();
            assertLe(total, max);
        }
    }

    // --------------------------------------------------------------- Treasury

    function test_treasury_withdrawRequiresRole() public {
        nvda.mint(address(treasury), 100 ether);
        vm.prank(admin);
        vm.expectRevert();
        treasury.withdrawERC20(address(nvda), admin, 1 ether, "ops");

        vm.prank(treasuryAdmin);
        treasury.withdrawERC20(address(nvda), bob, 1 ether, "grant");
        assertEq(nvda.balanceOf(bob), 10_000_001 ether);
    }

    function test_treasury_native() public {
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        (bool ok,) = address(treasury).call{value: 1 ether}("");
        assertTrue(ok);
        vm.prank(treasuryAdmin);
        treasury.withdrawNative(bob, 0.4 ether, "infra");
        assertEq(bob.balance, 0.4 ether);
    }

    // -------------------------------------------------------------- Emergency

    function test_emergency_globalPause() public {
        vm.prank(emergency);
        emergencyManager.globalPause("exploit suspected");
        assertTrue(emergencyManager.launchesPaused());
        assertTrue(emergencyManager.tradingPaused());
        assertTrue(emergencyManager.assetRegistryPaused());

        vm.prank(emergency);
        vm.expectRevert();
        emergencyManager.unpauseLaunches();

        vm.startPrank(admin);
        emergencyManager.unpauseLaunches();
        emergencyManager.unpauseTrading();
        emergencyManager.unpauseAssetRegistry();
        vm.stopPrank();
        assertFalse(emergencyManager.launchesPaused());
    }

    function test_emergency_requiresRole() public {
        vm.prank(riskManager);
        vm.expectRevert();
        emergencyManager.pauseTrading();
    }

    // ----------------------------------------------------------------- Oracle

    function test_oracle_normalizesDecimals() public view {
        (uint256 price,, IOracleAdapter.OracleStatus status) = oracle.getPriceUsd(address(nvda));
        assertEq(price, 180e18);
        assertEq(uint8(status), uint8(IOracleAdapter.OracleStatus.HEALTHY));
        assertEq(oracle.quoteAmountForUsd(address(nvda), 180e18), 1e18);
        assertEq(oracle.quoteAmountForUsd(address(usdg), 5e18), 5e6);
    }

    function test_oracle_staleAndHalted() public {
        vm.warp(block.timestamp + 1 days + 1);
        (,, IOracleAdapter.OracleStatus s) = oracle.getPriceUsd(address(nvda));
        assertEq(uint8(s), uint8(IOracleAdapter.OracleStatus.STALE));
        assertFalse(oracle.isHealthy(address(nvda)));
        vm.expectRevert();
        oracle.quoteAmountForUsd(address(nvda), 1e18);

        nvdaFeed.setAnswer(-1);
        (,, s) = oracle.getPriceUsd(address(nvda));
        assertEq(uint8(s), uint8(IOracleAdapter.OracleStatus.HALTED));
    }

    function test_testMockOracle_setAnswerOnlyOwner() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        nvdaFeed.setAnswer(1);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        nvdaFeed.setAlwaysFresh(true);
    }

    function test_oracle_noFeedReverts() public {
        vm.prank(admin);
        assetRegistry.setOracle(address(nvda), address(0));
        assertFalse(oracle.isHealthy(address(nvda)));
        vm.expectRevert(abi.encodeWithSelector(OracleAdapter.NoOracle.selector, address(nvda)));
        oracle.getPriceUsd(address(nvda));
    }

    // ------------------------------------------------------------ LaunchConfig

    function test_launchConfig_onlySuperAdmin_andValidated() public {
        vm.prank(feeAdmin);
        vm.expectRevert();
        factory.setLaunchConfig(PairFiFactory.LaunchConfig(TOTAL_SUPPLY, GRADUATION_USD, 1000));

        vm.prank(admin);
        vm.expectRevert(PairFiFactory.InvalidConfig.selector);
        factory.setLaunchConfig(PairFiFactory.LaunchConfig(TOTAL_SUPPLY, 0, 1000));

        vm.prank(admin);
        factory.setLaunchConfig(PairFiFactory.LaunchConfig(TOTAL_SUPPLY, 50_000 ether, 1000));
        (, uint256 g,) = factory.launchConfig();
        assertEq(g, 50_000 ether);
    }

    function test_secondaryBootstrap_defaultsAndSuperAdminOnly() public {
        assertEq(factory.secondaryMinSeedBps(), 500);
        assertEq(factory.secondaryMinGraduationUsd(), 5_000 ether);
        assertEq(factory.MIN_SECONDARY_MIN_SEED_BPS(), 1);
        assertEq(factory.MAX_SECONDARY_MIN_SEED_BPS(), 5_000);
        assertEq(factory.MIN_SECONDARY_MIN_GRADUATION_USD(), 1_000 ether);
        assertEq(factory.MAX_SECONDARY_MIN_GRADUATION_USD(), 1_000_000 ether);

        vm.prank(feeAdmin);
        vm.expectRevert(abi.encodeWithSelector(ProtocolControlled.Unauthorized.selector, bytes32(0), feeAdmin));
        factory.setSecondaryMinSeedBps(1_000);

        vm.prank(admin);
        factory.setSecondaryMinSeedBps(250);
        assertEq(factory.secondaryMinSeedBps(), 250);
    }
}
