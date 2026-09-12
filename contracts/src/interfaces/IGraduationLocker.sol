// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title IGraduationLocker
/// @notice Immutable custodian of PairFi V4 graduation liquidity. No principal withdrawal API.
///
///         Direct PoolManager position model (this milestone):
///         the locker *is* the position owner. There is no PositionManager ERC-721 for graduation
///         inventory. `IPositionManager` is not vendored and is not used.
interface IGraduationLocker {
    struct Position {
        bytes32 pairId;
        bytes32 poolId;
        uint256 positionId;
        uint128 liquidity;
        int24 tickLower;
        int24 tickUpper;
        bytes32 salt;
        address currency0;
        address currency1;
    }

    /// @dev No user-supplied PoolKey. The locker derives the PairFi key from pairId + tokens +
    ///      its immutable hook/fee/tickSpacing/manager.
    struct LockParams {
        bytes32 pairId;
        address baseToken;
        address quoteAsset;
        uint256 quotePer1e18Base;
        uint256 baseAmount;
        uint256 quoteAmount;
        address refundTo;
    }

    struct LockResult {
        bytes32 poolId;
        uint256 positionId;
        uint256 amount0Used;
        uint256 amount1Used;
        uint128 liquidity;
        int24 tickLower;
        int24 tickUpper;
    }

    event GraduationPositionLocked(
        bytes32 indexed pairId, bytes32 indexed poolId, uint256 positionId, uint128 liquidity
    );
    event PositionNftReceived(address indexed collection, uint256 indexed tokenId);
    event GraduationDustRefunded(
        bytes32 indexed pairId, address indexed token, uint256 leftover, uint256 tolerance
    );

    function lockGraduation(LockParams calldata params) external returns (LockResult memory result);
    function positionOf(bytes32 pairId) external view returns (Position memory);
    function supportsFeeCollection() external pure returns (bool);
}
