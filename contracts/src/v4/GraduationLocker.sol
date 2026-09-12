// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {LiquidityAmounts} from "@uniswap/v4-periphery/src/libraries/LiquidityAmounts.sol";

import {IGraduationLocker} from "../interfaces/IGraduationLocker.sol";
import {V4PriceMath} from "./V4PriceMath.sol";

/// @title GraduationLocker
/// @notice Immutable custodian of PairFi V4 graduation liquidity.
///
///         Invariant: graduation principal can never be withdrawn by a creator, admin, or this contract.
///         There is no transfer-out, decreaseLiquidity, or rescue of locked inventory.
///
///         The locker is the PoolManager position owner (stronger than a transferable NFT). It can also
///         receive a PositionManager ERC-721; received NFTs cannot be transferred out.
contract GraduationLocker is IGraduationLocker, IUnlockCallback, IERC721Receiver, ReentrancyGuard {
    using SafeERC20 for IERC20;
    using PoolIdLibrary for PoolKey;

    uint256 public constant DUST_ABS = 1000;
    uint256 public constant DUST_BPS = 10; // 0.10% of provided amount
    uint256 public constant DUST_BPS_DENOM = 10_000;

    IPoolManager public immutable poolManager;
    address public immutable deployer;

    address public liquidityManager;
    uint256 public nextPositionId = 1;

    mapping(bytes32 => Position) private _positions;
    mapping(address => mapping(uint256 => bool)) public lockedNfts;

    error ZeroAddress();
    error OnlyDeployer();
    error OnlyLiquidityManager();
    error OnlyPoolManager();
    error ManagerAlreadySet();
    error PairAlreadyLocked();
    error ZeroLiquidity();
    error GraduationLeftover(address token, uint256 leftover, uint256 tolerance);
    error NoPrincipalWithdrawal();

    constructor(IPoolManager poolManager_) {
        if (address(poolManager_) == address(0)) revert ZeroAddress();
        poolManager = poolManager_;
        deployer = msg.sender;
    }

    function setLiquidityManager(address liquidityManager_) external {
        if (msg.sender != deployer) revert OnlyDeployer();
        if (liquidityManager != address(0)) revert ManagerAlreadySet();
        if (liquidityManager_ == address(0)) revert ZeroAddress();
        liquidityManager = liquidityManager_;
    }

    /// @inheritdoc IGraduationLocker
    function lockGraduation(LockParams calldata params) external nonReentrant returns (LockResult memory result) {
        if (msg.sender != liquidityManager) revert OnlyLiquidityManager();
        if (_positions[params.pairId].positionId != 0) revert PairAlreadyLocked();

        // initialize is allowed outside unlock; hook admits only this locker as sender
        poolManager.initialize(params.key, params.sqrtPriceX96);

        result = abi.decode(poolManager.unlock(abi.encode(params)), (LockResult));
    }

    /// @inheritdoc IUnlockCallback
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert OnlyPoolManager();
        LockParams memory params = abi.decode(data, (LockParams));

        (int24 tickLower, int24 tickUpper) = V4PriceMath.fullRangeTicks(params.key.tickSpacing);
        uint160 sqrtLower = TickMath.getSqrtPriceAtTick(tickLower);
        uint160 sqrtUpper = TickMath.getSqrtPriceAtTick(tickUpper);
        uint128 liquidity = LiquidityAmounts.getLiquidityForAmounts(
            params.sqrtPriceX96, sqrtLower, sqrtUpper, params.amount0, params.amount1
        );
        if (liquidity == 0) revert ZeroLiquidity();

        bytes32 salt = params.pairId;
        (BalanceDelta delta,) = poolManager.modifyLiquidity(
            params.key,
            IPoolManager.ModifyLiquidityParams({
                tickLower: tickLower, tickUpper: tickUpper, liquidityDelta: int256(uint256(liquidity)), salt: salt
            }),
            ""
        );

        uint256 used0 = _payNegative(params.key.currency0, delta.amount0());
        uint256 used1 = _payNegative(params.key.currency1, delta.amount1());

        _refundOrRevert(Currency.unwrap(params.key.currency0), params.amount0, used0, params.refundTo);
        _refundOrRevert(Currency.unwrap(params.key.currency1), params.amount1, used1, params.refundTo);

        uint256 positionId = nextPositionId++;
        bytes32 poolId = PoolId.unwrap(params.key.toId());
        _positions[params.pairId] = Position({
            pairId: params.pairId,
            poolId: poolId,
            positionId: positionId,
            liquidity: liquidity,
            tickLower: tickLower,
            tickUpper: tickUpper,
            salt: salt,
            currency0: Currency.unwrap(params.key.currency0),
            currency1: Currency.unwrap(params.key.currency1)
        });

        emit GraduationPositionLocked(params.pairId, poolId, positionId, liquidity);

        return abi.encode(
            LockResult({
                poolId: poolId,
                positionId: positionId,
                amount0Used: used0,
                amount1Used: used1,
                liquidity: liquidity,
                tickLower: tickLower,
                tickUpper: tickUpper
            })
        );
    }

    function positionOf(bytes32 pairId) external view returns (Position memory) {
        return _positions[pairId];
    }

    /// @notice Fee collection / compounding is reserved. Zero-delta pokes are allowed by the hook; not implemented here.
    function supportsFeeCollection() external pure returns (bool) {
        return false;
    }

    /// @dev Accept a PositionManager (or any) ERC-721. There is no function that can transfer it back out.
    function onERC721Received(address, address, uint256 tokenId, bytes calldata) external returns (bytes4) {
        lockedNfts[msg.sender][tokenId] = true;
        emit PositionNftReceived(msg.sender, tokenId);
        return IERC721Receiver.onERC721Received.selector;
    }

    /// @dev Explicitly reject any attempt to invent a principal-extraction entry point in later upgrades.
    function withdrawPrincipal(address, uint256) external pure {
        revert NoPrincipalWithdrawal();
    }

    function decreaseLiquidity(bytes32, uint128) external pure {
        revert NoPrincipalWithdrawal();
    }

    function transferPositionNft(address, address, uint256) external pure {
        revert NoPrincipalWithdrawal();
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    function _payNegative(Currency currency, int128 delta) internal returns (uint256 used) {
        if (delta == 0) return 0;
        if (delta > 0) {
            // Adding full-range liquidity should never credit the locker; take would extract inventory.
            revert GraduationLeftover(Currency.unwrap(currency), uint256(uint128(delta)), 0);
        }
        used = uint256(uint128(-delta));
        address token = Currency.unwrap(currency);
        poolManager.sync(currency);
        IERC20(token).safeTransfer(address(poolManager), used);
        poolManager.settle();
    }

    function maxDust(uint256 provided) public pure returns (uint256) {
        uint256 rel = (provided * DUST_BPS) / DUST_BPS_DENOM;
        return rel > DUST_ABS ? rel : DUST_ABS;
    }

    function _refundOrRevert(address token, uint256 provided, uint256 used, address refundTo) internal {
        uint256 cap = maxDust(provided);
        if (used > provided) revert GraduationLeftover(token, used - provided, cap);
        uint256 leftover = provided - used;
        if (leftover > cap) revert GraduationLeftover(token, leftover, cap);
        if (leftover > 0 && refundTo != address(0)) {
            IERC20(token).safeTransfer(refundTo, leftover);
        }
    }
}
