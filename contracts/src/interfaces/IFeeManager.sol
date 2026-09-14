// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IFeeManager {
    event FeeChanged(bytes32 indexed feeType, uint256 previous, uint256 current, address indexed by);

    function BPS_DENOMINATOR() external view returns (uint256);
    function MAX_TRADING_FEE_BPS() external view returns (uint256);
    function MAX_LAUNCH_FEE() external view returns (uint256);
    function MAX_SECONDARY_PAIR_ACTIVATION_FEE_USD() external view returns (uint256);

    function creatorFeeBps() external view returns (uint16);
    function protocolFeeBps() external view returns (uint16);
    function launchFee() external view returns (uint256);
    function secondaryPairActivationFeeUsd() external view returns (uint256);

    function getTradingFee() external view returns (uint256 totalBps, uint256 creatorBps, uint256 protocolBps);
}
