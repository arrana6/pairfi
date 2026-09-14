// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ProtocolControlled} from "../security/ProtocolControlled.sol";

/// @title TreasuryManager
/// @notice Receives protocol fees (launch fees in native token, protocol trading fees in quote assets).
///         Withdrawals require TREASURY_MANAGER_ROLE, which must be held by a multisig — never by a server key.
///         The treasury only ever holds protocol-owned funds; it has no path to user balances.
contract TreasuryManager is ProtocolControlled, ReentrancyGuard {
    using SafeERC20 for IERC20;

    event TreasuryDeposit(address indexed token, address indexed from, uint256 amount);
    event TreasuryWithdrawal(address indexed token, address indexed to, uint256 amount, string reason, address by);
    event DestinationAllowlistEnabled(bool enabled, address indexed by);
    event WithdrawalDestinationSet(address indexed dest, bool approved, address indexed by);

    error NativeTransferFailed();
    error ZeroAmount();
    error DestinationNotApproved(address to);

    /// @notice When true, TREASURY_MANAGER_ROLE may only withdraw to approved destinations.
    ///         Disabled by default so a first deploy is not bricked; Super Admin should enable it
    ///         after seeding at least one destination (typically the treasury multisig).
    bool public destinationAllowlistEnabled;
    mapping(address => bool) public approvedWithdrawalDestination;

    constructor(address accessManager_) ProtocolControlled(accessManager_) {}

    receive() external payable {
        emit TreasuryDeposit(address(0), msg.sender, msg.value);
    }

    function setDestinationAllowlistEnabled(bool enabled) external onlyRole(SUPER_ADMIN_ROLE) {
        destinationAllowlistEnabled = enabled;
        emit DestinationAllowlistEnabled(enabled, msg.sender);
    }

    function setApprovedWithdrawalDestination(address dest, bool approved) external onlyRole(SUPER_ADMIN_ROLE) {
        if (dest == address(0)) revert ZeroAddress();
        approvedWithdrawalDestination[dest] = approved;
        emit WithdrawalDestinationSet(dest, approved, msg.sender);
    }

    function withdrawERC20(address token, address to, uint256 amount, string calldata reason)
        external
        nonReentrant
        onlyRole(accessManager.TREASURY_MANAGER_ROLE())
    {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        _assertDestination(to);
        IERC20(token).safeTransfer(to, amount);
        emit TreasuryWithdrawal(token, to, amount, reason, msg.sender);
    }

    function withdrawNative(address to, uint256 amount, string calldata reason)
        external
        nonReentrant
        onlyRole(accessManager.TREASURY_MANAGER_ROLE())
    {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        _assertDestination(to);
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert NativeTransferFailed();
        emit TreasuryWithdrawal(address(0), to, amount, reason, msg.sender);
    }

    function _assertDestination(address to) internal view {
        if (destinationAllowlistEnabled && !approvedWithdrawalDestination[to]) {
            revert DestinationNotApproved(to);
        }
    }
}
