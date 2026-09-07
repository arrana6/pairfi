// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IProtocolAccessManager} from "../interfaces/IProtocolAccessManager.sol";

/// @notice Mixin that delegates authorization to the shared ProtocolAccessManager.
abstract contract ProtocolControlled {
    IProtocolAccessManager public immutable accessManager;

    bytes32 internal constant SUPER_ADMIN_ROLE = 0x00;

    error Unauthorized(bytes32 role, address account);
    error ZeroAddress();

    constructor(address accessManager_) {
        if (accessManager_ == address(0)) revert ZeroAddress();
        accessManager = IProtocolAccessManager(accessManager_);
    }

    modifier onlyRole(bytes32 role) {
        _checkRole(role, msg.sender);
        _;
    }

    modifier onlyAnyRole(bytes32 roleA, bytes32 roleB) {
        if (!accessManager.hasRole(roleA, msg.sender) && !accessManager.hasRole(roleB, msg.sender)) {
            revert Unauthorized(roleA, msg.sender);
        }
        _;
    }

    function _checkRole(bytes32 role, address account) internal view {
        if (!accessManager.hasRole(role, account)) revert Unauthorized(role, account);
    }
}
