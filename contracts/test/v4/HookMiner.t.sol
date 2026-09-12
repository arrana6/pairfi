// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {HookMiner} from "v4-periphery/test/shared/HookMiner.sol";

import {PairFiGraduationHook} from "../../src/v4/PairFiGraduationHook.sol";
import {DeployGuards} from "../../src/deploy/DeployGuards.sol";
import {V4GraduationBase} from "./V4GraduationBase.t.sol";

contract HookMinerTest is V4GraduationBase {
    function test_hookMiner_deterministicFinalPermissionFlags() public {
        uint160 flags = uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG);
        assertEq(flags, uint160(1 << 13 | 1 << 9));
        assertEq(flags, 0x2200);

        bytes memory ctor = abi.encode(IPoolManager(address(poolManager)), address(locker));
        (address predicted, bytes32 salt) =
            HookMiner.find(address(this), flags, type(PairFiGraduationHook).creationCode, ctor);

        assertEq(uint160(predicted) & Hooks.ALL_HOOK_MASK, flags);

        PairFiGraduationHook mined =
            new PairFiGraduationHook{salt: salt}(IPoolManager(address(poolManager)), address(locker));
        assertEq(address(mined), predicted);
        assertEq(mined.requiredFlags(), flags);
        assertTrue(mined.getHookPermissions().beforeInitialize);
        assertTrue(mined.getHookPermissions().beforeRemoveLiquidity);
        assertFalse(mined.getHookPermissions().beforeSwap);
    }

    function test_officialPoolManagerConstant_notCalled() public pure {
        assertEq(DeployGuards.OFFICIAL_4663_POOL_MANAGER, 0x8366a39CC670B4001A1121B8F6A443A643e40951);
    }

    function test_hookMiner_broadcastBlockedOn4663EvenWithForkFlag() public {
        DeployGuards.assertHookMineAllowed(4663, true);
        vm.expectRevert(DeployGuards.HookBroadcastBlocked.selector);
        this.wrapBroadcast(4663);
        vm.expectRevert(DeployGuards.HookBroadcastBlocked.selector);
        this.wrapBroadcast(46630);
    }

    function wrapBroadcast(uint256 chainId) external pure {
        DeployGuards.assertHookBroadcastAllowed(chainId);
    }
}
