// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {HookMiner} from "v4-periphery/test/shared/HookMiner.sol";
import {PairFiGraduationHook} from "../src/v4/PairFiGraduationHook.sol";

/// @notice Local/dev CREATE2 miner for PairFiGraduationHook. Does not target public chains.
///
/// Env:
///   POOL_MANAGER   V4 PoolManager address
///   INITIALIZER    GraduationLocker address (only contract allowed to initialize PairFi pools)
///   DEPLOY_HOOK    "true" to broadcast a local CREATE2 deploy (chain 31337 only)
contract MineGraduationHook is Script {
    address constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    function run() external {
        if (block.chainid == 4663 || block.chainid == 46630) {
            revert("MineGraduationHook: Robinhood public-chain deploy is disabled");
        }

        address poolManager = vm.envAddress("POOL_MANAGER");
        address initializer = vm.envAddress("INITIALIZER");
        uint160 flags = uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG);
        bytes memory ctor = abi.encode(IPoolManager(poolManager), initializer);

        address deployer = vm.envOr("HOOK_DEPLOYER", CREATE2_DEPLOYER);
        (address hookAddress, bytes32 salt) =
            HookMiner.find(deployer, flags, type(PairFiGraduationHook).creationCode, ctor);

        console2.log("hookAddress", hookAddress);
        console2.logBytes32(salt);
        console2.log("flags", flags);

        if (!vm.envOr("DEPLOY_HOOK", false)) return;
        if (block.chainid != 31337) revert("MineGraduationHook: deploy allowed on local Anvil only");

        vm.startBroadcast();
        PairFiGraduationHook hook = new PairFiGraduationHook{salt: salt}(IPoolManager(poolManager), initializer);
        vm.stopBroadcast();
        require(address(hook) == hookAddress, "hook address mismatch");
    }
}
