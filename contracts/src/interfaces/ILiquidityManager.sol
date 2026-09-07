// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface ILiquidityManager {
    event LiquidityCreated(
        address indexed pool,
        address indexed baseToken,
        address indexed quoteAsset,
        uint256 baseAmount,
        uint256 quoteAmount,
        uint256 lpAmount,
        bool permanentlyLocked
    );

    function createPoolAndLock(address baseToken, address quoteAsset, uint256 baseAmount, uint256 quoteAmount)
        external
        returns (address pool);

    function poolFor(address baseToken, address quoteAsset) external view returns (address);
    function lockedLiquidity(address pool) external view returns (uint256);
}
