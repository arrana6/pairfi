// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {HookMiner} from "v4-periphery/test/shared/HookMiner.sol";
import {PairFiGraduationHook} from "../src/v4/PairFiGraduationHook.sol";
import {DeployGuards} from "../src/deploy/DeployGuards.sol";

/// @notice CREATE2 miner for PairFiGraduationHook. Does not deploy a hook unless explicitly asked,
///         and never broadcasts on Robinhood Mainnet 4663 or Testnet 46630 (including Anvil forks).
///
/// Env:
///   POOL_MANAGER                 V4 PoolManager (ignored on chain 4663 — official constant is used)
///   INITIALIZER                  GraduationLocker address
///   DEPLOY_HOOK                  "true" to broadcast a local CREATE2 deploy (chain 31337 only; default off)
///   PAIRFI_I_AM_ON_AN_ANVIL_FORK "true" to allow *mining* on a local Anvil fork of 4663/46630
///   HOOK_DEPLOYER                CREATE2 deployer (default official 0x4e59…956C)
///
/// Official 4663 PoolManager (do not call): 0x8366a39CC670B4001A1121B8F6A443A643e40951
contract MineGraduationHook is Script {
    address constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    function run() external {
        bool anvilFork = vm.envOr("PAIRFI_I_AM_ON_AN_ANVIL_FORK", false);
        DeployGuards.assertHookMineAllowed(block.chainid, anvilFork);

        address poolManager = block.chainid == DeployGuards.ROBINHOOD_MAINNET
            ? DeployGuards.OFFICIAL_4663_POOL_MANAGER
            : vm.envAddress("POOL_MANAGER");
        address initializer = vm.envAddress("INITIALIZER");
        uint160 flags = uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG);
        bytes memory ctor = abi.encode(IPoolManager(poolManager), initializer);

        address deployer = vm.envOr("HOOK_DEPLOYER", CREATE2_DEPLOYER);
        (address hookAddress, bytes32 salt) =
            HookMiner.find(deployer, flags, type(PairFiGraduationHook).creationCode, ctor);

        console2.log("hookAddress", hookAddress);
        console2.logBytes32(salt);
        console2.log("flags", flags);
        console2.log("poolManager (not called)", poolManager);

        if (!vm.envOr("DEPLOY_HOOK", false)) return;
        DeployGuards.assertHookBroadcastAllowed(block.chainid);

        vm.startBroadcast();
        PairFiGraduationHook hook = new PairFiGraduationHook{salt: salt}(IPoolManager(poolManager), initializer);
        vm.stopBroadcast();
        require(address(hook) == hookAddress, "hook address mismatch");
    }
}
