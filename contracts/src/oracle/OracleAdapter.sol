// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ProtocolControlled} from "../security/ProtocolControlled.sol";
import {IOracleAdapter} from "../interfaces/IOracleAdapter.sol";
import {IAssetRegistry} from "../interfaces/IAssetRegistry.sol";
import {AggregatorV3Interface} from "../interfaces/IUniswapV2.sol";

/// @title OracleAdapter
/// @notice Normalizes Chainlink-style feeds to 1e18 USD prices. Used for *valuation* only (graduation targets,
///         analytics, USD reference prices). It is never used as an execution price — the bonding curve and
///         the AMM determine execution prices.
/// @dev The feed address for each asset is read from the AssetRegistry, so oracle changes go through the
///      registry's super-admin/timelock path and are indexed as AssetOracleSet events.
contract OracleAdapter is ProtocolControlled, IOracleAdapter {
    IAssetRegistry public immutable assetRegistry;

    /// @notice Maximum age of a feed answer before it is treated as STALE.
    uint256 public stalenessThreshold;

    error NoOracle(address asset);
    error OracleUnavailable(address asset, OracleStatus status);

    constructor(address accessManager_, address assetRegistry_, uint256 stalenessThreshold_)
        ProtocolControlled(accessManager_)
    {
        if (assetRegistry_ == address(0)) revert ZeroAddress();
        assetRegistry = IAssetRegistry(assetRegistry_);
        stalenessThreshold = stalenessThreshold_;
    }

    function setStalenessThreshold(uint256 threshold) external onlyRole(SUPER_ADMIN_ROLE) {
        emit StalenessThresholdSet(stalenessThreshold, threshold);
        stalenessThreshold = threshold;
    }

    function getPriceUsd(address asset)
        public
        view
        returns (uint256 price, uint256 updatedAt, OracleStatus status)
    {
        address feed = assetRegistry.getAsset(asset).oracle;
        if (feed == address(0)) revert NoOracle(asset);

        (, int256 answer,, uint256 updated,) = AggregatorV3Interface(feed).latestRoundData();
        uint8 feedDecimals = AggregatorV3Interface(feed).decimals();

        if (answer <= 0) return (0, updated, OracleStatus.HALTED);

        uint256 raw = uint256(answer);
        if (feedDecimals < 18) {
            price = raw * (10 ** (18 - feedDecimals));
        } else if (feedDecimals > 18) {
            price = raw / (10 ** (feedDecimals - 18));
        } else {
            price = raw;
        }
        updatedAt = updated;
        status = block.timestamp > updated + stalenessThreshold ? OracleStatus.STALE : OracleStatus.HEALTHY;
    }

    function quoteAmountForUsd(address asset, uint256 usdAmount) external view returns (uint256) {
        (uint256 price,, OracleStatus status) = getPriceUsd(asset);
        if (status != OracleStatus.HEALTHY) revert OracleUnavailable(asset, status);
        uint8 decimals = assetRegistry.getAsset(asset).decimals;
        // usd (1e18) * 10^decimals / price (1e18) = raw quote units
        return (usdAmount * (10 ** decimals)) / price;
    }

    function isHealthy(address asset) external view returns (bool) {
        if (assetRegistry.getAsset(asset).oracle == address(0)) return false;
        (,, OracleStatus status) = getPriceUsd(asset);
        return status == OracleStatus.HEALTHY;
    }
}
