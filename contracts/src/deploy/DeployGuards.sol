// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title DeployGuards
/// @notice Fail-closed checks for PairFi deploys and hook mining. Pure / view-free so unit tests
///         can exercise them without broadcasting.
///
///         Production-target deploys must not silently disable V4. V2 is explicit, test/legacy only.
///         Robinhood Mainnet (4663) deploy stays blocked. Robinhood Testnet (46630) redeploy stays
///         blocked unless an unmistakable override is passed for an intentional future migration.
library DeployGuards {
    uint256 internal constant ROBINHOOD_MAINNET = 4663;
    uint256 internal constant ROBINHOOD_TESTNET = 46630;
    uint256 internal constant LOCAL_ANVIL = 31337;

    /// @dev Official Uniswap V4 PoolManager on Robinhood Mainnet 4663. Do not call it from scripts.
    address internal constant OFFICIAL_4663_POOL_MANAGER = 0x8366a39CC670B4001A1121B8F6A443A643e40951;

    enum GraduationMode {
        UNSET,
        V2_LEGACY_TEST,
        V4
    }

    error MainnetDeployDisabled();
    error TestnetRedeployDisabled();
    error GraduationModeRequired();
    error V2ModeNotAllowedOnMainnet();
    error V4ConfigRequired(bytes32 field);
    error UntrustedPoolManager(address given);
    error V4NotAvailableOnTestnet();
    error HookMineBlockedOnPublicChain();
    error HookBroadcastBlocked();

    function parseMode(string memory mode) internal pure returns (GraduationMode) {
        bytes32 h = keccak256(bytes(mode));
        if (h == keccak256("V2_LEGACY_TEST")) return GraduationMode.V2_LEGACY_TEST;
        if (h == keccak256("V4")) return GraduationMode.V4;
        revert GraduationModeRequired();
    }

    /// @notice PairFi mainnet (4663) deploy is disabled. Do not enable a real 4663 deploy here.
    function assertMainnetDeployBlocked(uint256 chainId) internal pure {
        if (chainId == ROBINHOOD_MAINNET) revert MainnetDeployDisabled();
    }

    /// @notice Default-refuse a 46630 redeploy. Override is only for an intentional future migration.
    function assertTestnetRedeployAllowed(uint256 chainId, bool iIntendToRedeploy46630) internal pure {
        if (chainId == ROBINHOOD_TESTNET && !iIntendToRedeploy46630) revert TestnetRedeployDisabled();
    }

    /// @dev Future 4663: V4 is mandatory. V2 is never a production-target path on that chain.
    function assertGraduationModeForChain(uint256 chainId, GraduationMode mode) internal pure {
        if (mode == GraduationMode.UNSET) revert GraduationModeRequired();
        if (chainId == ROBINHOOD_MAINNET && mode != GraduationMode.V4) revert V2ModeNotAllowedOnMainnet();
    }

    /// @notice V4 addresses fail-closed. Random env PoolManager is rejected on 4663.
    function assertV4Addresses(uint256 chainId, address poolManager, address hook, address locker, address v4Manager)
        internal
        pure
    {
        if (poolManager == address(0)) revert V4ConfigRequired("poolManager");
        if (hook == address(0)) revert V4ConfigRequired("hook");
        if (locker == address(0)) revert V4ConfigRequired("locker");
        if (v4Manager == address(0)) revert V4ConfigRequired("v4LiquidityManager");

        if (chainId == ROBINHOOD_TESTNET) revert V4NotAvailableOnTestnet();

        if (chainId == ROBINHOOD_MAINNET && poolManager != OFFICIAL_4663_POOL_MANAGER) {
            revert UntrustedPoolManager(poolManager);
        }
    }

    /// @notice Hook address mining may run on a local Anvil 4663/46630 fork when explicitly labeled.
    ///         Real public-chain runs stay blocked.
    function assertHookMineAllowed(uint256 chainId, bool iAmOnAnAnvilFork) internal pure {
        if ((chainId == ROBINHOOD_MAINNET || chainId == ROBINHOOD_TESTNET) && !iAmOnAnAnvilFork) {
            revert HookMineBlockedOnPublicChain();
        }
    }

    /// @notice CREATE2 hook broadcast is local Anvil (31337) only. Forks of 4663/46630 stay blocked.
    function assertHookBroadcastAllowed(uint256 chainId) internal pure {
        if (chainId != LOCAL_ANVIL) revert HookBroadcastBlocked();
    }
}
