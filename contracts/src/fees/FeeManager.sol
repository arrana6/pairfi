// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ProtocolControlled} from "../security/ProtocolControlled.sol";
import {IFeeManager} from "../interfaces/IFeeManager.sol";

/// @title FeeManager
/// @notice Holds protocol fee configuration. Hard caps are enforced here so that no role — including the
///         super admin — can set an abusive fee. The GUI validates too, but the contract is the final authority.
/// @dev FEE_MANAGER_ROLE is intended to be held by the timelocked multisig in production.
///
/// Caps (immutable):
///   MAX_TRADING_FEE_BPS                      = 300  (3.00% total creator + protocol)
///   MAX_LAUNCH_FEE                           = 0.5 ether (native; PairFi launch stays FREE at 0 by policy)
///   MAX_SECONDARY_PAIR_ACTIVATION_FEE_USD    = 10_000e18 ($10,000 USD-equivalent)
///
/// Working testnet trading default (set at deploy, still configurable under the cap):
///   creator 30 bps (0.30%) + protocol 95 bps (0.95%) = 125 bps (1.25%)
contract FeeManager is ProtocolControlled, IFeeManager {
    uint256 public constant BPS_DENOMINATOR = 10_000;
    /// @notice Total (creator + protocol) bonding-curve trading fee can never exceed 3%.
    uint256 public constant MAX_TRADING_FEE_BPS = 300;
    /// @notice Native-token launch fee can never exceed 0.5 ETH.
    uint256 public constant MAX_LAUNCH_FEE = 0.5 ether;
    /// @notice Secondary-pair activation fee, denominated in 1e18 USD, can never exceed $10,000.
    uint256 public constant MAX_SECONDARY_PAIR_ACTIVATION_FEE_USD = 10_000 ether;

    bytes32 public constant FEE_TYPE_CREATOR = keccak256("CREATOR_FEE_BPS");
    bytes32 public constant FEE_TYPE_PROTOCOL = keccak256("PROTOCOL_FEE_BPS");
    bytes32 public constant FEE_TYPE_LAUNCH = keccak256("LAUNCH_FEE");
    bytes32 public constant FEE_TYPE_SECONDARY_ACTIVATION = keccak256("SECONDARY_PAIR_ACTIVATION_FEE_USD");

    uint16 public override creatorFeeBps;
    uint16 public override protocolFeeBps;
    uint256 public override launchFee;
    uint256 public override secondaryPairActivationFeeUsd;

    error FeeExceedsMax(uint256 requested, uint256 max);

    constructor(
        address accessManager_,
        uint16 creatorFeeBps_,
        uint16 protocolFeeBps_,
        uint256 launchFee_,
        uint256 secondaryPairActivationFeeUsd_
    ) ProtocolControlled(accessManager_) {
        _validateTrading(creatorFeeBps_, protocolFeeBps_);
        if (launchFee_ > MAX_LAUNCH_FEE) revert FeeExceedsMax(launchFee_, MAX_LAUNCH_FEE);
        if (secondaryPairActivationFeeUsd_ > MAX_SECONDARY_PAIR_ACTIVATION_FEE_USD) {
            revert FeeExceedsMax(secondaryPairActivationFeeUsd_, MAX_SECONDARY_PAIR_ACTIVATION_FEE_USD);
        }
        creatorFeeBps = creatorFeeBps_;
        protocolFeeBps = protocolFeeBps_;
        launchFee = launchFee_;
        secondaryPairActivationFeeUsd = secondaryPairActivationFeeUsd_;
    }

    /// @notice Update the bonding-curve trading fee split. Both values change atomically so the total is always
    ///         validated as a unit.
    function setTradingFee(uint16 creatorFeeBps_, uint16 protocolFeeBps_)
        external
        onlyRole(accessManager.FEE_MANAGER_ROLE())
    {
        _validateTrading(creatorFeeBps_, protocolFeeBps_);
        emit FeeChanged(FEE_TYPE_CREATOR, creatorFeeBps, creatorFeeBps_, msg.sender);
        emit FeeChanged(FEE_TYPE_PROTOCOL, protocolFeeBps, protocolFeeBps_, msg.sender);
        creatorFeeBps = creatorFeeBps_;
        protocolFeeBps = protocolFeeBps_;
    }

    function setLaunchFee(uint256 launchFee_) external onlyRole(accessManager.FEE_MANAGER_ROLE()) {
        if (launchFee_ > MAX_LAUNCH_FEE) revert FeeExceedsMax(launchFee_, MAX_LAUNCH_FEE);
        emit FeeChanged(FEE_TYPE_LAUNCH, launchFee, launchFee_, msg.sender);
        launchFee = launchFee_;
    }

    /// @notice USD-denominated secondary pair activation fee (1e18 = $1). Converted to the selected quote asset
    ///         at activation time via the oracle. 100% is paid to TreasuryManager. Zero disables the fee.
    function setSecondaryPairActivationFeeUsd(uint256 feeUsd_)
        external
        onlyRole(accessManager.FEE_MANAGER_ROLE())
    {
        if (feeUsd_ > MAX_SECONDARY_PAIR_ACTIVATION_FEE_USD) {
            revert FeeExceedsMax(feeUsd_, MAX_SECONDARY_PAIR_ACTIVATION_FEE_USD);
        }
        emit FeeChanged(FEE_TYPE_SECONDARY_ACTIVATION, secondaryPairActivationFeeUsd, feeUsd_, msg.sender);
        secondaryPairActivationFeeUsd = feeUsd_;
    }

    function getTradingFee() external view returns (uint256 totalBps, uint256 creatorBps, uint256 protocolBps) {
        creatorBps = creatorFeeBps;
        protocolBps = protocolFeeBps;
        totalBps = creatorBps + protocolBps;
    }

    function _validateTrading(uint16 creatorFeeBps_, uint16 protocolFeeBps_) internal pure {
        uint256 total = uint256(creatorFeeBps_) + uint256(protocolFeeBps_);
        if (total > MAX_TRADING_FEE_BPS) revert FeeExceedsMax(total, MAX_TRADING_FEE_BPS);
    }
}
