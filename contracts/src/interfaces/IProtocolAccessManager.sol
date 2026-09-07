// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IProtocolAccessManager {
    function hasRole(bytes32 role, address account) external view returns (bool);
    function ASSET_MANAGER_ROLE() external view returns (bytes32);
    function RISK_MANAGER_ROLE() external view returns (bytes32);
    function FEE_MANAGER_ROLE() external view returns (bytes32);
    function TREASURY_MANAGER_ROLE() external view returns (bytes32);
    function EMERGENCY_ROLE() external view returns (bytes32);
    function OPERATIONS_ROLE() external view returns (bytes32);
}
