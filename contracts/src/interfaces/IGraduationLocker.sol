// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

/// @title IGraduationLocker
/// @notice Immutable custodian of PairFi V4 graduation liquidity. No principal withdrawal API.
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

    struct LockParams {
        bytes32 pairId;
        PoolKey key;
        uint160 sqrtPriceX96;
        uint256 amount0;
        uint256 amount1;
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

    function lockGraduation(LockParams calldata params) external returns (LockResult memory result);
    function positionOf(bytes32 pairId) external view returns (Position memory);
    function supportsFeeCollection() external pure returns (bool);
}
