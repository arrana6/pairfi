// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ProtocolControlled} from "../security/ProtocolControlled.sol";
import {IBondingCurve} from "../interfaces/IBondingCurve.sol";
import {BondingCurve} from "./BondingCurve.sol";

/// @title BondingCurveFactory
/// @notice Deploys BondingCurve instances on behalf of the PairFiFactory. Keeping deployment in a dedicated
///         contract keeps PairFiFactory below the bytecode limit and allows the curve implementation to be
///         swapped (by pointing PairFiFactory at a new curve factory through governance) without touching the
///         launch orchestration logic.
contract BondingCurveFactory is ProtocolControlled {
    address public launchFactory;

    mapping(address => bool) public isCurve;

    event LaunchFactorySet(address indexed previous, address indexed current);
    event CurveDeployed(address indexed curve, address indexed baseToken, address indexed quoteAsset);

    error OnlyLaunchFactory();

    constructor(address accessManager_) ProtocolControlled(accessManager_) {}

    function setLaunchFactory(address factory_) external onlyRole(SUPER_ADMIN_ROLE) {
        if (factory_ == address(0)) revert ZeroAddress();
        emit LaunchFactorySet(launchFactory, factory_);
        launchFactory = factory_;
    }

    function createCurve(IBondingCurve.CurveInit calldata init) external returns (address curve) {
        if (msg.sender != launchFactory) revert OnlyLaunchFactory();
        curve = address(new BondingCurve(init));
        isCurve[curve] = true;
        emit CurveDeployed(curve, init.baseToken, init.quoteAsset);
    }
}
