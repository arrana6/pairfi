// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";

/// @title PairFiGraduationHook
/// @notice Minimal V4 hook: only the GraduationLocker may initialize a PairFi pool, and the
///         locker's graduation position cannot be removed. Third-party LPs may remove their own
///         liquidity. No swap-fee, creator-fee, or dynamic-fee logic.
/// @dev Address must encode BEFORE_INITIALIZE_FLAG | BEFORE_REMOVE_LIQUIDITY_FLAG (official Hooks bits).
///      Flags are unchanged: `beforeRemoveLiquidity` still fires for every remove; the hook now
///      gates on `sender == initializer` (the locker / position owner).
contract PairFiGraduationHook is IHooks {
    IPoolManager public immutable poolManager;
    address public immutable initializer;

    error NotPoolManager();
    error HookNotImplemented();
    error UnauthorizedInitialize(address sender);
    error GraduationLiquidityLocked();

    constructor(IPoolManager poolManager_, address initializer_) {
        if (address(poolManager_) == address(0) || initializer_ == address(0)) {
            revert UnauthorizedInitialize(address(0));
        }
        poolManager = poolManager_;
        initializer = initializer_;
        Hooks.validateHookPermissions(this, getHookPermissions());
    }

    function getHookPermissions() public pure returns (Hooks.Permissions memory) {
        return Hooks.Permissions({
            beforeInitialize: true,
            afterInitialize: false,
            beforeAddLiquidity: false,
            afterAddLiquidity: false,
            beforeRemoveLiquidity: true,
            afterRemoveLiquidity: false,
            beforeSwap: false,
            afterSwap: false,
            beforeDonate: false,
            afterDonate: false,
            beforeSwapReturnDelta: false,
            afterSwapReturnDelta: false,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }

    function requiredFlags() public pure returns (uint160) {
        return uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG);
    }

    function beforeInitialize(address sender, PoolKey calldata, uint160) external view returns (bytes4) {
        _onlyPoolManager();
        if (sender != initializer) revert UnauthorizedInitialize(sender);
        return IHooks.beforeInitialize.selector;
    }

    function beforeRemoveLiquidity(
        address sender,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata params,
        bytes calldata
    ) external view returns (bytes4) {
        _onlyPoolManager();
        // Official Hooks routes liquidityDelta <= 0 here. Allow 0-delta pokes for future fee collection.
        // V4 `sender` is the modifyLiquidity caller and therefore the position owner.
        // Revert only when the PairFi locker removes its graduation position. Other owners may
        // remove their own LP. The locker has no decreaseLiquidity path, so principal stays locked.
        if (params.liquidityDelta < 0 && sender == initializer) revert GraduationLiquidityLocked();
        return IHooks.beforeRemoveLiquidity.selector;
    }

    function afterInitialize(address, PoolKey calldata, uint160, int24) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function beforeAddLiquidity(address, PoolKey calldata, IPoolManager.ModifyLiquidityParams calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterAddLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function afterRemoveLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function beforeSwap(address, PoolKey calldata, IPoolManager.SwapParams calldata, bytes calldata)
        external
        pure
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        revert HookNotImplemented();
    }

    function afterSwap(address, PoolKey calldata, IPoolManager.SwapParams calldata, BalanceDelta, bytes calldata)
        external
        pure
        returns (bytes4, int128)
    {
        revert HookNotImplemented();
    }

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function _onlyPoolManager() internal view {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
    }
}
