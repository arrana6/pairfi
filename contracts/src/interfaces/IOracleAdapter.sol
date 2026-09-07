// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IOracleAdapter {
    enum OracleStatus {
        UNKNOWN,
        HEALTHY,
        STALE,
        HALTED
    }

    event StalenessThresholdSet(uint256 previous, uint256 current);

    /// @notice USD price scaled to 1e18. Reverts if there is no oracle configured for the asset.
    function getPriceUsd(address asset) external view returns (uint256 price, uint256 updatedAt, OracleStatus status);

    /// @notice Convert a USD amount (1e18) into raw quote asset units using the asset's decimals.
    function quoteAmountForUsd(address asset, uint256 usdAmount) external view returns (uint256);

    function isHealthy(address asset) external view returns (bool);
}
