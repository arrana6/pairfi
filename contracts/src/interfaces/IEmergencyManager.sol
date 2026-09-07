// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IEmergencyManager {
    event LaunchesPausedSet(bool paused, address indexed by);
    event TradingPausedSet(bool paused, address indexed by);
    event AssetRegistryPausedSet(bool paused, address indexed by);
    event GlobalPause(address indexed by, string reason);

    function launchesPaused() external view returns (bool);
    function tradingPaused() external view returns (bool);
    function assetRegistryPaused() external view returns (bool);
}
