// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ProtocolControlled} from "../security/ProtocolControlled.sol";
import {IPairRegistry} from "../interfaces/IPairRegistry.sol";
import {IBondingCurve} from "../interfaces/IBondingCurve.sol";

/// @title PairRegistry
/// @notice Canonical index of every PairFi market. The pair (base token × quote asset) is the primary object.
/// @dev pairId = keccak256(baseToken, quoteAsset) so a given base/quote combination has exactly one market.
contract PairRegistry is ProtocolControlled, IPairRegistry {
    address public factory;

    mapping(bytes32 => Pair) private _pairs;
    mapping(bytes32 => IPairRegistry.V4Graduation) private _v4;
    mapping(address => bytes32) private _curveToPair;
    mapping(address => bytes32) private _primaryPairOf;
    mapping(address => bytes32[]) private _pairsByToken;
    bytes32[] private _pairIds;

    event FactorySet(address indexed previous, address indexed current);

    error OnlyFactory();
    error OnlyPairCurve();
    error PairAlreadyExists(bytes32 pairId);
    error PairNotFound(bytes32 pairId);
    error InvalidStatusTransition(MarketStatus from, MarketStatus to);
    error IndexOutOfBounds();

    constructor(address accessManager_) ProtocolControlled(accessManager_) {}

    /// @dev One-time wiring performed by the deployer, then locked behind the super admin.
    function setFactory(address factory_) external onlyRole(SUPER_ADMIN_ROLE) {
        if (factory_ == address(0)) revert ZeroAddress();
        emit FactorySet(factory, factory_);
        factory = factory_;
    }

    // ---------------------------------------------------------------------
    // Factory / curve hooks
    // ---------------------------------------------------------------------

    function registerPair(address baseToken, address quoteAsset, address bondingCurve, address creator)
        external
        returns (bytes32 pairId)
    {
        if (msg.sender != factory) revert OnlyFactory();
        pairId = computePairId(baseToken, quoteAsset);
        if (_pairs[pairId].status != MarketStatus.NONE) revert PairAlreadyExists(pairId);

        _pairs[pairId] = Pair({
            pairId: pairId,
            baseToken: baseToken,
            quoteAsset: quoteAsset,
            bondingCurve: bondingCurve,
            ammPool: address(0),
            creator: creator,
            createdAt: uint64(block.timestamp),
            graduatedAt: 0,
            status: MarketStatus.ACTIVE_CURVE,
            statusBeforePause: MarketStatus.NONE
        });
        _curveToPair[bondingCurve] = pairId;
        _pairIds.push(pairId);
        if (_pairsByToken[baseToken].length == 0) {
            _primaryPairOf[baseToken] = pairId;
        }
        _pairsByToken[baseToken].push(pairId);

        emit PairRegistered(pairId, baseToken, quoteAsset, bondingCurve, creator);
        emit MarketStatusChanged(pairId, MarketStatus.NONE, MarketStatus.ACTIVE_CURVE);
    }

    function markGraduating(bytes32 pairId) external {
        Pair storage p = _requirePairCurve(pairId);
        if (p.status != MarketStatus.ACTIVE_CURVE) revert InvalidStatusTransition(p.status, MarketStatus.GRADUATING);
        p.status = MarketStatus.GRADUATING;
        emit MarketStatusChanged(pairId, MarketStatus.ACTIVE_CURVE, MarketStatus.GRADUATING);
    }

    function recordGraduation(bytes32 pairId, address ammPool) external {
        Pair storage p = _requirePairCurve(pairId);
        _assertCanCompleteGraduation(p);
        MarketStatus previous = p.status;
        p.status = MarketStatus.GRADUATED;
        p.ammPool = ammPool;
        p.graduatedAt = uint64(block.timestamp);
        emit MarketStatusChanged(pairId, previous, MarketStatus.GRADUATED);
        emit MarketGraduated(pairId, ammPool, uint64(block.timestamp));
    }

    function recordV4Graduation(bytes32 pairId, IPairRegistry.V4Graduation calldata rec) external {
        Pair storage p = _requirePairCurve(pairId);
        _assertCanCompleteGraduation(p);
        MarketStatus previous = p.status;
        p.status = MarketStatus.GRADUATED;
        p.graduatedAt = uint64(block.timestamp);
        // ammPool stays address(0) for V4 — do not overload it with poolId
        _v4[pairId] = rec;
        emit MarketStatusChanged(pairId, previous, MarketStatus.GRADUATED);
        emit MarketGraduated(pairId, rec.locker, uint64(block.timestamp));
        emit V4GraduationRecorded(pairId, rec.poolId, rec.positionId, rec.hook, rec.locker, rec.fee, rec.tickSpacing);
    }

    // ---------------------------------------------------------------------
    // Risk / emergency controls
    // ---------------------------------------------------------------------

    /// @notice Pause a market. For curve-stage markets this halts the bonding curve on-chain.
    ///         For graduated markets the AMM pool is outside protocol control; the status is a protocol-level
    ///         flag that frontends and integrators must respect, and it is documented as such.
    function pauseMarket(bytes32 pairId, string calldata reason)
        external
        onlyAnyRole(accessManager.RISK_MANAGER_ROLE(), accessManager.EMERGENCY_ROLE())
    {
        Pair storage p = _requirePair(pairId);
        if (p.status == MarketStatus.PAUSED || p.status == MarketStatus.DEPRECATED) {
            revert InvalidStatusTransition(p.status, MarketStatus.PAUSED);
        }
        p.statusBeforePause = p.status;
        MarketStatus previous = p.status;
        p.status = MarketStatus.PAUSED;
        if (previous != MarketStatus.GRADUATED) {
            IBondingCurve(p.bondingCurve).setPaused(true);
        }
        emit MarketStatusChanged(pairId, previous, MarketStatus.PAUSED);
        emit MarketPaused(pairId, msg.sender, reason);
    }

    function unpauseMarket(bytes32 pairId) external onlyAnyRole(accessManager.RISK_MANAGER_ROLE(), SUPER_ADMIN_ROLE) {
        Pair storage p = _requirePair(pairId);
        if (p.status != MarketStatus.PAUSED) revert InvalidStatusTransition(p.status, p.statusBeforePause);
        MarketStatus restored = p.statusBeforePause;
        p.status = restored;
        p.statusBeforePause = MarketStatus.NONE;
        if (restored != MarketStatus.GRADUATED) {
            IBondingCurve(p.bondingCurve).setPaused(false);
        }
        emit MarketStatusChanged(pairId, MarketStatus.PAUSED, restored);
        emit MarketUnpaused(pairId, msg.sender);
    }

    /// @notice Permanently retire a market from the protocol. Curve trading is halted; a graduated pool keeps
    ///         existing on the AMM because the protocol does not own user liquidity.
    function deprecateMarket(bytes32 pairId, string calldata reason) external onlyRole(SUPER_ADMIN_ROLE) {
        Pair storage p = _requirePair(pairId);
        MarketStatus previous = p.status;
        if (previous == MarketStatus.DEPRECATED) revert InvalidStatusTransition(previous, MarketStatus.DEPRECATED);
        MarketStatus underlying = previous == MarketStatus.PAUSED ? p.statusBeforePause : previous;
        // Persist the lifecycle under deprecation so GRADUATING markets can still complete graduation (S2).
        p.statusBeforePause = underlying;
        p.status = MarketStatus.DEPRECATED;
        if (underlying != MarketStatus.GRADUATED && !IBondingCurve(p.bondingCurve).paused()) {
            IBondingCurve(p.bondingCurve).setPaused(true);
        }
        emit MarketStatusChanged(pairId, previous, MarketStatus.DEPRECATED);
        emit MarketPaused(pairId, msg.sender, reason);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    function computePairId(address baseToken, address quoteAsset) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(baseToken, quoteAsset));
    }

    function getPair(bytes32 pairId) external view returns (Pair memory) {
        return _pairs[pairId];
    }

    function getV4Graduation(bytes32 pairId) external view returns (IPairRegistry.V4Graduation memory) {
        return _v4[pairId];
    }

    function pairIdFor(address baseToken, address quoteAsset) external view returns (bytes32) {
        bytes32 id = computePairId(baseToken, quoteAsset);
        return _pairs[id].status == MarketStatus.NONE ? bytes32(0) : id;
    }

    function isRegisteredCurve(address curve) external view returns (bool) {
        return _curveToPair[curve] != bytes32(0);
    }

    function pairIdOfCurve(address curve) external view returns (bytes32) {
        return _curveToPair[curve];
    }

    function pairCount() external view returns (uint256) {
        return _pairIds.length;
    }

    function pairIdAt(uint256 index) external view returns (bytes32) {
        return _pairIds[index];
    }

    function primaryPairOf(address baseToken) external view returns (bytes32) {
        return _primaryPairOf[baseToken];
    }

    function isPrimaryPair(bytes32 pairId) external view returns (bool) {
        Pair storage p = _pairs[pairId];
        if (p.status == MarketStatus.NONE) return false;
        return _primaryPairOf[p.baseToken] == pairId;
    }

    function pairCountOf(address baseToken) external view returns (uint256) {
        return _pairsByToken[baseToken].length;
    }

    function pairIdOfTokenAt(address baseToken, uint256 index) external view returns (bytes32) {
        if (index >= _pairsByToken[baseToken].length) revert IndexOutOfBounds();
        return _pairsByToken[baseToken][index];
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    function _requirePair(bytes32 pairId) internal view returns (Pair storage p) {
        p = _pairs[pairId];
        if (p.status == MarketStatus.NONE) revert PairNotFound(pairId);
    }

    function _requirePairCurve(bytes32 pairId) internal view returns (Pair storage p) {
        p = _requirePair(pairId);
        if (msg.sender != p.bondingCurve) revert OnlyPairCurve();
    }

    /// @dev A market that reached GRADUATING can complete graduation even if later paused or deprecated.
    function _assertCanCompleteGraduation(Pair storage p) internal view {
        MarketStatus underlying =
            (p.status == MarketStatus.PAUSED || p.status == MarketStatus.DEPRECATED) ? p.statusBeforePause : p.status;
        if (underlying != MarketStatus.GRADUATING) {
            revert InvalidStatusTransition(p.status, MarketStatus.GRADUATED);
        }
    }
}
