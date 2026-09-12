// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {DeployGuards} from "../../src/deploy/DeployGuards.sol";

contract DeployGuardsTest is Test {
    function test_mainnetDeployBlocked() public {
        vm.expectRevert(DeployGuards.MainnetDeployDisabled.selector);
        this.wrapMainnet(4663);
        this.wrapMainnet(31337);
        this.wrapMainnet(46630);
    }

    function test_46630_redeployBlockedWithoutOverride() public {
        vm.expectRevert(DeployGuards.TestnetRedeployDisabled.selector);
        this.wrap46630(46630, false);
    }

    function test_46630_redeployAllowedWithExplicitOverride() public {
        this.wrap46630(46630, true);
        this.wrap46630(31337, false);
    }

    function test_mode_required_and_explicitV2() public {
        assertEq(uint8(DeployGuards.parseMode("V2_LEGACY_TEST")), uint8(DeployGuards.GraduationMode.V2_LEGACY_TEST));
        assertEq(uint8(DeployGuards.parseMode("V4")), uint8(DeployGuards.GraduationMode.V4));
        vm.expectRevert(DeployGuards.GraduationModeRequired.selector);
        this.wrapParse("");
        vm.expectRevert(DeployGuards.GraduationModeRequired.selector);
        this.wrapParse("V2");
    }

    function test_future4663_v4Mandatory() public {
        vm.expectRevert(DeployGuards.V2ModeNotAllowedOnMainnet.selector);
        this.wrapMode(4663, DeployGuards.GraduationMode.V2_LEGACY_TEST);
        this.wrapMode(4663, DeployGuards.GraduationMode.V4);
        this.wrapMode(31337, DeployGuards.GraduationMode.V2_LEGACY_TEST);
    }

    function test_v4_failClosedMissingAddresses() public {
        vm.expectRevert(abi.encodeWithSelector(DeployGuards.V4ConfigRequired.selector, bytes32("poolManager")));
        this.wrapV4(31337, address(0), address(1), address(2), address(3));
        vm.expectRevert(abi.encodeWithSelector(DeployGuards.V4ConfigRequired.selector, bytes32("hook")));
        this.wrapV4(31337, address(1), address(0), address(2), address(3));
        vm.expectRevert(abi.encodeWithSelector(DeployGuards.V4ConfigRequired.selector, bytes32("locker")));
        this.wrapV4(31337, address(1), address(2), address(0), address(3));
        vm.expectRevert(abi.encodeWithSelector(DeployGuards.V4ConfigRequired.selector, bytes32("v4LiquidityManager")));
        this.wrapV4(31337, address(1), address(2), address(3), address(0));
    }

    function test_v4_rejectsRandomPoolManagerOn4663() public {
        vm.expectRevert(abi.encodeWithSelector(DeployGuards.UntrustedPoolManager.selector, address(0xBEEF)));
        this.wrapV4(4663, address(0xBEEF), address(1), address(2), address(3));

        this.wrapV4(4663, DeployGuards.OFFICIAL_4663_POOL_MANAGER, address(1), address(2), address(3));
    }

    function test_v4_notAvailableOn46630() public {
        vm.expectRevert(DeployGuards.V4NotAvailableOnTestnet.selector);
        this.wrapV4(46630, address(1), address(2), address(3), address(4));
    }

    function test_hookMine_publicChainBlocked_anvilForkAllowed() public {
        vm.expectRevert(DeployGuards.HookMineBlockedOnPublicChain.selector);
        this.wrapMine(4663, false);
        vm.expectRevert(DeployGuards.HookMineBlockedOnPublicChain.selector);
        this.wrapMine(46630, false);
        this.wrapMine(4663, true);
        this.wrapMine(46630, true);
        this.wrapMine(31337, false);
    }

    function test_hookBroadcast_onlyLocalAnvil() public {
        this.wrapBroadcast(31337);
        vm.expectRevert(DeployGuards.HookBroadcastBlocked.selector);
        this.wrapBroadcast(4663);
        vm.expectRevert(DeployGuards.HookBroadcastBlocked.selector);
        this.wrapBroadcast(46630);
    }

    function wrapMainnet(uint256 chainId) external pure {
        DeployGuards.assertMainnetDeployBlocked(chainId);
    }

    function wrap46630(uint256 chainId, bool ov) external pure {
        DeployGuards.assertTestnetRedeployAllowed(chainId, ov);
    }

    function wrapParse(string calldata mode) external pure {
        DeployGuards.parseMode(mode);
    }

    function wrapMode(uint256 chainId, DeployGuards.GraduationMode mode) external pure {
        DeployGuards.assertGraduationModeForChain(chainId, mode);
    }

    function wrapV4(uint256 chainId, address pm, address hook, address locker, address lm) external pure {
        DeployGuards.assertV4Addresses(chainId, pm, hook, locker, lm);
    }

    function wrapMine(uint256 chainId, bool fork) external pure {
        DeployGuards.assertHookMineAllowed(chainId, fork);
    }

    function wrapBroadcast(uint256 chainId) external pure {
        DeployGuards.assertHookBroadcastAllowed(chainId);
    }
}
