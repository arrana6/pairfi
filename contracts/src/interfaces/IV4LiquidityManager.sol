// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title IV4LiquidityManager
/// @notice Production Uniswap V4 graduation surface. PoolKey is derived internally — callers never supply one.
interface IV4LiquidityManager {
    struct GraduationResult {
        bytes32 poolId;
        uint256 positionId;
        uint256 baseUsed;
        uint256 quoteUsed;
        uint24 fee;
        int24 tickSpacing;
        address hook;
        address locker;
    }

    event V4LiquidityPositionCreated(
        bytes32 indexed pairId,
        bytes32 indexed poolId,
        uint256 positionId,
        address indexed locker,
        address currency0,
        address currency1,
        uint256 amount0,
        uint256 amount1,
        uint128 liquidity,
        int24 tickLower,
        int24 tickUpper,
        uint160 sqrtPriceX96
    );

    /// @notice Migrate curve inventory into a derived PairFi V4 pool and lock it.
    /// @param pairId PairFi pair id (must belong to `msg.sender`).
    /// @param baseToken PairFi token (18 decimals).
    /// @param quoteAsset Registered quote asset.
    /// @param baseAmount Remaining base inventory to migrate.
    /// @param quoteAmount Real quote reserve to migrate (fees excluded).
    /// @param quotePer1e18Base Final bonding-curve spot: quote raw units per 1e18 base raw units.
    function graduateAndLock(
        bytes32 pairId,
        address baseToken,
        address quoteAsset,
        uint256 baseAmount,
        uint256 quoteAmount,
        uint256 quotePer1e18Base
    ) external returns (GraduationResult memory result);
}
