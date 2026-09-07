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

    error NativeTransferFailed();
    error ZeroAmount();

    constructor(address accessManager_) ProtocolControlled(accessManager_) {}

    receive() external payable {
        emit TreasuryDeposit(address(0), msg.sender, msg.value);
    }

    function withdrawERC20(address token, address to, uint256 amount, string calldata reason)
        external
        nonReentrant
        onlyRole(accessManager.TREASURY_MANAGER_ROLE())
    {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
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
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert NativeTransferFailed();
        emit TreasuryWithdrawal(address(0), to, amount, reason, msg.sender);
    }
}
