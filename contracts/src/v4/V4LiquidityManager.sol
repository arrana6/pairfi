// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";

import {ProtocolControlled} from "../security/ProtocolControlled.sol";
import {IPairRegistry} from "../interfaces/IPairRegistry.sol";
import {IV4LiquidityManager} from "../interfaces/IV4LiquidityManager.sol";
import {IGraduationLocker} from "../interfaces/IGraduationLocker.sol";
import {V4PriceMath} from "./V4PriceMath.sol";

/// @title V4LiquidityManager
/// @notice Production graduation manager. Derives the PairFi PoolKey, initializes at the final curve
///         price, mints full-range liquidity, and sends custody to GraduationLocker.
///
///         Does not accept a caller-supplied pool address or PoolKey. Does not sweep leftovers to treasury.
contract V4LiquidityManager is ProtocolControlled, ReentrancyGuard, IV4LiquidityManager {
    using SafeERC20 for IERC20;
    using PoolIdLibrary for PoolKey;
    using LPFeeLibrary for uint24;

    IPairRegistry public immutable pairRegistry;
    IPoolManager public immutable poolManager;
    IGraduationLocker public immutable locker;
    address public immutable hook;
    uint24 public immutable fee;
    int24 public immutable tickSpacing;

    /// @dev 0.30% Uniswap medium tier — pool LP fee only; bonding-curve economics are unchanged.
    uint24 public constant DEFAULT_FEE = 3000;
    int24 public constant DEFAULT_TICK_SPACING = 60;

    error OnlyRegisteredCurve();
    error TokenMismatch();
    error ZeroLiquidity();
    error InvalidHook();
    error InvalidFee();
    error UnsupportedTokenBehavior(address token, uint256 expected, uint256 received);
    error NativeCurrencyUnsupported();

    constructor(
        address accessManager_,
        address pairRegistry_,
        address poolManager_,
        address locker_,
        address hook_,
        uint24 fee_,
        int24 tickSpacing_
    ) ProtocolControlled(accessManager_) {
        if (pairRegistry_ == address(0) || poolManager_ == address(0) || locker_ == address(0) || hook_ == address(0)) {
            revert ZeroAddress();
        }
        if (fee_ == 0 || fee_.isDynamicFee()) revert InvalidFee();
        if (tickSpacing_ <= 0) revert InvalidFee();
        uint160 flags = uint160(hook_) & Hooks.ALL_HOOK_MASK;
        uint160 expected = uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG);
        if (flags != expected) revert InvalidHook();

        pairRegistry = IPairRegistry(pairRegistry_);
        poolManager = IPoolManager(poolManager_);
        locker = IGraduationLocker(locker_);
        hook = hook_;
        fee = fee_;
        tickSpacing = tickSpacing_;
    }

    /// @inheritdoc IV4LiquidityManager
    function graduateAndLock(
        bytes32 pairId,
        address baseToken,
        address quoteAsset,
        uint256 baseAmount,
        uint256 quoteAmount,
        uint256 quotePer1e18Base
    ) external nonReentrant returns (GraduationResult memory result) {
        if (!pairRegistry.isRegisteredCurve(msg.sender)) revert OnlyRegisteredCurve();
        if (pairRegistry.pairIdOfCurve(msg.sender) != pairId) revert OnlyRegisteredCurve();
        IPairRegistry.Pair memory pair = pairRegistry.getPair(pairId);
        if (pair.baseToken != baseToken || pair.quoteAsset != quoteAsset) revert TokenMismatch();
        if (baseAmount == 0 || quoteAmount == 0) revert ZeroLiquidity();
        if (baseToken == address(0) || quoteAsset == address(0)) revert NativeCurrencyUnsupported();

        _pullExact(baseToken, msg.sender, baseAmount);
        _pullExact(quoteAsset, msg.sender, quoteAmount);
        IERC20(baseToken).safeTransfer(address(locker), baseAmount);
        IERC20(quoteAsset).safeTransfer(address(locker), quoteAmount);

        result = _lock(pairId, baseToken, quoteAsset, baseAmount, quoteAmount, quotePer1e18Base, msg.sender);
    }

    function _lock(
        bytes32 pairId,
        address baseToken,
        address quoteAsset,
        uint256 baseAmount,
        uint256 quoteAmount,
        uint256 quotePer1e18Base,
        address refundTo
    ) internal returns (GraduationResult memory result) {
        PoolKey memory key = derivePoolKey(baseToken, quoteAsset);
        uint160 sqrtPriceX96 = V4PriceMath.sqrtPriceX96FromCurvePrice(baseToken, quoteAsset, quotePer1e18Base);
        bool baseIs0 = baseToken < quoteAsset;

        IGraduationLocker.LockResult memory locked = locker.lockGraduation(
            IGraduationLocker.LockParams({
                pairId: pairId,
                baseToken: baseToken,
                quoteAsset: quoteAsset,
                quotePer1e18Base: quotePer1e18Base,
                baseAmount: baseAmount,
                quoteAmount: quoteAmount,
                refundTo: refundTo
            })
        );
        // `key` / `sqrtPriceX96` are derived here for the event only; the locker re-derives both.

        result.poolId = locked.poolId;
        result.positionId = locked.positionId;
        result.baseUsed = baseIs0 ? locked.amount0Used : locked.amount1Used;
        result.quoteUsed = baseIs0 ? locked.amount1Used : locked.amount0Used;
        result.fee = fee;
        result.tickSpacing = tickSpacing;
        result.hook = hook;
        result.locker = address(locker);

        emit V4LiquidityPositionCreated(
            pairId,
            locked.poolId,
            locked.positionId,
            address(locker),
            Currency.unwrap(key.currency0),
            Currency.unwrap(key.currency1),
            locked.amount0Used,
            locked.amount1Used,
            locked.liquidity,
            locked.tickLower,
            locked.tickUpper,
            sqrtPriceX96
        );
    }

    /// @notice Canonical PairFi PoolKey. Never takes a user-supplied key or pool address.
    function derivePoolKey(address baseToken, address quoteAsset) public view returns (PoolKey memory key) {
        if (baseToken == quoteAsset || baseToken == address(0) || quoteAsset == address(0)) {
            revert NativeCurrencyUnsupported();
        }
        address token0 = baseToken < quoteAsset ? baseToken : quoteAsset;
        address token1 = baseToken < quoteAsset ? quoteAsset : baseToken;
        key = PoolKey({
            currency0: Currency.wrap(token0),
            currency1: Currency.wrap(token1),
            fee: fee,
            tickSpacing: tickSpacing,
            hooks: IHooks(hook)
        });
    }

    function derivePoolId(address baseToken, address quoteAsset) external view returns (bytes32) {
        return PoolId.unwrap(derivePoolKey(baseToken, quoteAsset).toId());
    }

    function _pullExact(address token, address from, uint256 amount) internal {
        uint256 beforeBal = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransferFrom(from, address(this), amount);
        uint256 received = IERC20(token).balanceOf(address(this)) - beforeBal;
        if (received != amount) revert UnsupportedTokenBehavior(token, amount, received);
    }
}
