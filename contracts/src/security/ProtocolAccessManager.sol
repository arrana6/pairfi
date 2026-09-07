// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {AccessControlEnumerable} from "@openzeppelin/contracts/access/extensions/AccessControlEnumerable.sol";
import {IProtocolAccessManager} from "../interfaces/IProtocolAccessManager.sol";

/// @title ProtocolAccessManager
/// @notice Single source of truth for protocol roles. Every other PairFi contract consults this
///         contract instead of managing its own role set, so the permission model can be audited in one place.
/// @dev DEFAULT_ADMIN_ROLE is intended to be held by a TimelockController whose proposer is a Safe multisig.
///      EMERGENCY_ROLE is intended to be held directly by the Safe (no timelock) so incidents can be handled fast.
contract ProtocolAccessManager is AccessControlEnumerable, IProtocolAccessManager {
    bytes32 public constant ASSET_MANAGER_ROLE = keccak256("ASSET_MANAGER_ROLE");
    bytes32 public constant RISK_MANAGER_ROLE = keccak256("RISK_MANAGER_ROLE");
    bytes32 public constant FEE_MANAGER_ROLE = keccak256("FEE_MANAGER_ROLE");
    bytes32 public constant TREASURY_MANAGER_ROLE = keccak256("TREASURY_MANAGER_ROLE");
    bytes32 public constant EMERGENCY_ROLE = keccak256("EMERGENCY_ROLE");
    bytes32 public constant OPERATIONS_ROLE = keccak256("OPERATIONS_ROLE");

    error ZeroAddress();

    constructor(address superAdmin) {
        if (superAdmin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, superAdmin);
    }

    function hasRole(bytes32 role, address account)
        public
        view
        override(AccessControl, IAccessControl, IProtocolAccessManager)
        returns (bool)
    {
        return AccessControl.hasRole(role, account);
    }
}
