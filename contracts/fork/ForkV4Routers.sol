// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice LOCAL FORK ONLY helpers for talking to the real Robinhood 4663 PoolManager.
///         Not used by offline unit tests. Not a production router.

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";

contract ForkLiquidityAttacker is IUnlockCallback {
    IPoolManager public immutable manager;

    constructor(IPoolManager manager_) {
        manager = manager_;
    }

    function attack(PoolKey calldata key, IPoolManager.ModifyLiquidityParams calldata params) external {
        manager.unlock(abi.encode(key, params, msg.sender));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(manager), "not pm");
        (PoolKey memory key, IPoolManager.ModifyLiquidityParams memory params,) =
            abi.decode(data, (PoolKey, IPoolManager.ModifyLiquidityParams, address));
        manager.modifyLiquidity(key, params, "");
        return "";
    }
}

contract ForkLiquidityRouter is IUnlockCallback {
    IPoolManager public immutable manager;

    constructor(IPoolManager manager_) {
        manager = manager_;
    }

    function modify(PoolKey calldata key, IPoolManager.ModifyLiquidityParams calldata params) external {
        manager.unlock(abi.encode(key, params, msg.sender));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(manager), "not pm");
        (PoolKey memory key, IPoolManager.ModifyLiquidityParams memory params, address payer) =
            abi.decode(data, (PoolKey, IPoolManager.ModifyLiquidityParams, address));
        (BalanceDelta delta,) = manager.modifyLiquidity(key, params, "");
        _settle(key.currency0, delta.amount0(), payer);
        _settle(key.currency1, delta.amount1(), payer);
        return "";
    }

    function _settle(Currency currency, int128 amt, address payer) internal {
        if (amt == 0) return;
        address token = Currency.unwrap(currency);
        if (amt < 0) {
            uint256 need = uint256(uint128(-amt));
            manager.sync(currency);
            IERC20(token).transferFrom(payer, address(manager), need);
            manager.settle();
        } else {
            manager.take(currency, payer, uint256(uint128(amt)));
        }
    }
}

contract ForkDonateRouter is IUnlockCallback {
    IPoolManager public immutable manager;

    constructor(IPoolManager manager_) {
        manager = manager_;
    }

    function donate(PoolKey calldata key, uint256 amount0, uint256 amount1) external {
        manager.unlock(abi.encode(key, amount0, amount1, msg.sender));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(manager), "not pm");
        (PoolKey memory key, uint256 amount0, uint256 amount1, address payer) =
            abi.decode(data, (PoolKey, uint256, uint256, address));
        manager.donate(key, amount0, amount1, "");
        if (amount0 > 0) {
            manager.sync(key.currency0);
            IERC20(Currency.unwrap(key.currency0)).transferFrom(payer, address(manager), amount0);
            manager.settle();
        }
        if (amount1 > 0) {
            manager.sync(key.currency1);
            IERC20(Currency.unwrap(key.currency1)).transferFrom(payer, address(manager), amount1);
            manager.settle();
        }
        return "";
    }
}

contract ForkSwapRouter is IUnlockCallback {
    IPoolManager public immutable manager;

    constructor(IPoolManager manager_) {
        manager = manager_;
    }

    function swap(PoolKey calldata key, IPoolManager.SwapParams calldata params) external returns (BalanceDelta delta) {
        delta = abi.decode(manager.unlock(abi.encode(key, params, msg.sender)), (BalanceDelta));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(manager), "not pm");
        (PoolKey memory key, IPoolManager.SwapParams memory params, address payer) =
            abi.decode(data, (PoolKey, IPoolManager.SwapParams, address));
        BalanceDelta delta = manager.swap(key, params, "");
        _settle(key.currency0, delta.amount0(), payer);
        _settle(key.currency1, delta.amount1(), payer);
        return abi.encode(delta);
    }

    function _settle(Currency currency, int128 amt, address payer) internal {
        if (amt == 0) return;
        address token = Currency.unwrap(currency);
        if (amt < 0) {
            uint256 need = uint256(uint128(-amt));
            manager.sync(currency);
            IERC20(token).transferFrom(payer, address(manager), need);
            manager.settle();
        } else {
            manager.take(currency, payer, uint256(uint128(amt)));
        }
    }
}
