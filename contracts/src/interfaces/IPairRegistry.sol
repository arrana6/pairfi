// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IPairRegistry {
    enum MarketStatus {
        NONE,
        CREATED,
        ACTIVE_CURVE,
        GRADUATING,
        GRADUATED,
        PAUSED,
        DEPRECATED
    }

    struct Pair {
        bytes32 pairId;
        address baseToken;
        address quoteAsset;
        address bondingCurve;
        address ammPool;
        address creator;
        uint64 createdAt;
        uint64 graduatedAt;
        MarketStatus status;
        MarketStatus statusBeforePause;
    }

    event PairRegistered(
        bytes32 indexed pairId,
        address indexed baseToken,
        address indexed quoteAsset,
        address bondingCurve,
        address creator
    );
    event MarketStatusChanged(bytes32 indexed pairId, MarketStatus previous, MarketStatus current);
    event MarketPaused(bytes32 indexed pairId, address indexed by, string reason);
    event MarketUnpaused(bytes32 indexed pairId, address indexed by);
    event MarketGraduated(bytes32 indexed pairId, address indexed ammPool, uint64 graduatedAt);
    event V4GraduationRecorded(
        bytes32 indexed pairId,
        bytes32 indexed poolId,
        uint256 positionId,
        address hook,
        address locker,
        uint24 fee,
        int24 tickSpacing
    );

    /// @dev V4 sidecar. Not folded into `Pair` so existing `getPair` / frontend ABIs stay stable.
    struct V4Graduation {
        bytes32 poolId;
        uint256 positionId;
        address hook;
        address locker;
        uint24 fee;
        int24 tickSpacing;
    }

    function registerPair(address baseToken, address quoteAsset, address bondingCurve, address creator)
        external
        returns (bytes32 pairId);
    function markGraduating(bytes32 pairId) external;
    function recordGraduation(bytes32 pairId, address ammPool) external;
    function recordV4Graduation(bytes32 pairId, V4Graduation calldata rec) external;

    function computePairId(address baseToken, address quoteAsset) external pure returns (bytes32);
    function getPair(bytes32 pairId) external view returns (Pair memory);
    function getV4Graduation(bytes32 pairId) external view returns (V4Graduation memory);
    function pairIdFor(address baseToken, address quoteAsset) external view returns (bytes32);
    function pairIdOfCurve(address curve) external view returns (bytes32);
    function isRegisteredCurve(address curve) external view returns (bool);
    function pairCount() external view returns (uint256);
    function pairIdAt(uint256 index) external view returns (bytes32);
    function primaryPairOf(address baseToken) external view returns (bytes32);
    function isPrimaryPair(bytes32 pairId) external view returns (bool);
    function pairCountOf(address baseToken) external view returns (uint256);
    function pairIdOfTokenAt(address baseToken, uint256 index) external view returns (bytes32);
}
