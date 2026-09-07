// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IAssetRegistry {
    enum AssetType {
        CRYPTO,
        STABLECOIN,
        STOCK_TOKEN,
        ETF,
        COMMODITY,
        RWA,
        FAN_TOKEN,
        OTHER
    }

    enum AssetStatus {
        NONE,
        PENDING,
        ACTIVE,
        PAUSED,
        DEPRECATED
    }

    enum VerificationLevel {
        EXPERIMENTAL,
        COMMUNITY,
        VERIFIED
    }

    struct Asset {
        address token;
        uint64 chainId;
        uint8 decimals;
        AssetType assetType;
        AssetStatus status;
        VerificationLevel verification;
        address oracle;
        uint64 addedAt;
        string symbol;
        string name;
    }

    event AssetAdded(
        address indexed token,
        uint64 chainId,
        AssetType assetType,
        string symbol,
        string name,
        uint8 decimals,
        address oracle,
        VerificationLevel verification
    );
    event AssetUpdated(address indexed token, string symbol, string name, AssetType assetType);
    event AssetStatusChanged(address indexed token, AssetStatus previous, AssetStatus current, string reason);
    event AssetOracleSet(address indexed token, address previous, address current);
    event AssetVerificationSet(address indexed token, VerificationLevel previous, VerificationLevel current);

    function getAsset(address token) external view returns (Asset memory);
    function isActiveQuote(address token) external view returns (bool);
    function isRegistered(address token) external view returns (bool);
    function assetCount() external view returns (uint256);
    function assetAt(uint256 index) external view returns (address);
}
