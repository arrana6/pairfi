// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ProtocolControlled} from "./ProtocolControlled.sol";
import {IEmergencyManager} from "../interfaces/IEmergencyManager.sol";

/// @title EmergencyManager
/// @notice Protocol-wide circuit breakers. Pausing is available to EMERGENCY_ROLE without a timelock so that
///         incidents can be handled quickly. Un-pausing is restricted to the super admin (timelocked multisig),
///         which forces a deliberate, reviewed recovery.
contract EmergencyManager is ProtocolControlled, IEmergencyManager {
    bool public override launchesPaused;
    bool public override tradingPaused;
    bool public override assetRegistryPaused;

    constructor(address accessManager_) ProtocolControlled(accessManager_) {}

    modifier onlyPauser() {
        if (
            !accessManager.hasRole(accessManager.EMERGENCY_ROLE(), msg.sender)
                && !accessManager.hasRole(SUPER_ADMIN_ROLE, msg.sender)
        ) revert Unauthorized(accessManager.EMERGENCY_ROLE(), msg.sender);
        _;
    }

    function pauseLaunches() external onlyPauser {
        launchesPaused = true;
        emit LaunchesPausedSet(true, msg.sender);
    }

    function pauseTrading() external onlyPauser {
        tradingPaused = true;
        emit TradingPausedSet(true, msg.sender);
    }

    function pauseAssetRegistry() external onlyPauser {
        assetRegistryPaused = true;
        emit AssetRegistryPausedSet(true, msg.sender);
    }

    function globalPause(string calldata reason) external onlyPauser {
        launchesPaused = true;
        tradingPaused = true;
        assetRegistryPaused = true;
        emit LaunchesPausedSet(true, msg.sender);
        emit TradingPausedSet(true, msg.sender);
        emit AssetRegistryPausedSet(true, msg.sender);
        emit GlobalPause(msg.sender, reason);
    }

    function unpauseLaunches() external onlyRole(SUPER_ADMIN_ROLE) {
        launchesPaused = false;
        emit LaunchesPausedSet(false, msg.sender);
    }

    function unpauseTrading() external onlyRole(SUPER_ADMIN_ROLE) {
        tradingPaused = false;
        emit TradingPausedSet(false, msg.sender);
    }

    function unpauseAssetRegistry() external onlyRole(SUPER_ADMIN_ROLE) {
        assetRegistryPaused = false;
        emit AssetRegistryPausedSet(false, msg.sender);
    }
}
