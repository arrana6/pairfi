// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {LiquidityAmounts} from "@uniswap/v4-periphery/src/libraries/LiquidityAmounts.sol";

import {IGraduationLocker} from "../interfaces/IGraduationLocker.sol";
import {IPairRegistry} from "../interfaces/IPairRegistry.sol";
import {V4PriceMath} from "./V4PriceMath.sol";

/// @title GraduationLocker
/// @notice Immutable custodian of PairFi V4 graduation liquidity.
///
///         Direct PoolManager position model (kept for the 4663 fork milestone):
///         - Ownership: this contract is the V4 position owner `(owner = locker, salt = pairId)`.
///           There is no PositionManager NFT for graduation inventory. `IPositionManager` is not
///           vendored and is not used. A PairFi receipt `positionId` is assigned for the registry.
///         - What the position is: a full-range `modifyLiquidity` position in the singleton
///           PoolManager, keyed by `(locker, tickLower, tickUpper, salt=pairId)`.
///         - Principal lock: (1) this contract exposes no decrease / transfer / rescue that can
///           move graduation inventory; (2) the hook reverts if *this* locker removes liquidity;
///           (3) only the locker can modify its own position, so third parties cannot take it.
///         - Future fee collect: zero-delta poke (`liquidityDelta == 0`) is reserved; not implemented.
///         - Increase liquidity: not implemented; a later manager could add to the same salt.
///         - Autocompound: out of scope.
///         - What a PositionManager would change: an ERC-721 owned by this locker, plus POSM
///           `decreaseLiquidity` / `collect` surfaces that must still be bricked or never called.
///           Do not switch for the 4663 fork milestone.
///
///         Invariant: graduation principal can never be withdrawn by a creator, admin, or this contract.
///
/// @dev `setLiquidityManager` is one-time and irreversible. A wrong first manager cannot be replaced.
contract GraduationLocker is IGraduationLocker, IUnlockCallback, IERC721Receiver, ReentrancyGuard {
    using SafeERC20 for IERC20;
    using PoolIdLibrary for PoolKey;

    /// @dev Absolute rounding bound only. The previous 10 bps-of-provided cap ($100 on a $100k
    ///      graduation) is removed. Leftover above this bound reverts the entire graduation.
    ///      Exact max leftover: 100_000_000 raw units when `decimals() >= 8` (1e8 wei / 1e-10 token
    ///      on 18-dec — sized for full-range V4 integer leftover, still ~1e12× smaller than $100);
    ///      1_000 raw units otherwise (0.001 units on a 6-dec quote).
    uint256 public constant DUST_ABS_HIGH_DEC = 100_000_000;
    uint256 public constant DUST_ABS_LOW_DEC = 1_000;
    uint8 public constant DUST_HIGH_DEC_THRESHOLD = 8;

    IPoolManager public immutable poolManager;
    IPairRegistry public immutable pairRegistry;
    address public immutable hook;
    uint24 public immutable fee;
    int24 public immutable tickSpacing;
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
    error PairNotFound();
    error TokenMismatch();
    error UnrelatedPoolKey();
    error ZeroLiquidity();
    error InvalidPoolConfig();
    error GraduationLeftover(address token, uint256 leftover, uint256 tolerance);
    error NoPrincipalWithdrawal();

    constructor(IPoolManager poolManager_, IPairRegistry pairRegistry_, address hook_, uint24 fee_, int24 tickSpacing_) {
        if (address(poolManager_) == address(0) || address(pairRegistry_) == address(0) || hook_ == address(0)) {
            revert ZeroAddress();
        }
        if (fee_ == 0 || tickSpacing_ <= 0) revert InvalidPoolConfig();
        poolManager = poolManager_;
        pairRegistry = pairRegistry_;
        hook = hook_;
        fee = fee_;
        tickSpacing = tickSpacing_;
        deployer = msg.sender;
    }

    /// @notice One-time wiring of the V4 liquidity manager. Irreversible.
    /// @dev Only `deployer` may call. Zero is rejected. A second call reverts.
    ///      A wrong first manager cannot be replaced — there is no admin path. Redeploy the locker.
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

        PoolKey memory key = _intendedKey(params);
        uint160 sqrtPriceX96 =
            V4PriceMath.sqrtPriceX96FromCurvePrice(params.baseToken, params.quoteAsset, params.quotePer1e18Base);

        // initialize is allowed outside unlock; hook admits only this locker as sender
        poolManager.initialize(key, sqrtPriceX96);

        result = abi.decode(poolManager.unlock(abi.encode(params, key, sqrtPriceX96)), (LockResult));
    }

    /// @inheritdoc IUnlockCallback
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert OnlyPoolManager();
        (LockParams memory params, PoolKey memory key, uint160 sqrtPriceX96) =
            abi.decode(data, (LockParams, PoolKey, uint160));
        if (PoolId.unwrap(key.toId()) != PoolId.unwrap(_intendedKey(params).toId())) revert UnrelatedPoolKey();
        return abi.encode(_mintAndRecord(params, key, sqrtPriceX96));
    }

    function positionOf(bytes32 pairId) external view returns (Position memory) {
        return _positions[pairId];
    }

    /// @notice Canonical PairFi PoolKey. Never takes a user-supplied key.
    function derivePoolKey(address baseToken, address quoteAsset) public view returns (PoolKey memory key) {
        if (baseToken == address(0) || quoteAsset == address(0) || baseToken == quoteAsset) revert TokenMismatch();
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

    /// @notice Exact leftover cap for `token`. Rounding bound only — not a percentage of TVL.
    function maxDust(address token) public view returns (uint256) {
        uint8 dec = IERC20Metadata(token).decimals();
        return dec >= DUST_HIGH_DEC_THRESHOLD ? DUST_ABS_HIGH_DEC : DUST_ABS_LOW_DEC;
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    function _mintAndRecord(LockParams memory params, PoolKey memory key, uint160 sqrtPriceX96)
        internal
        returns (LockResult memory result)
    {
        (int24 tickLower, int24 tickUpper) = V4PriceMath.fullRangeTicks(key.tickSpacing);
        uint128 liquidity = LiquidityAmounts.getLiquidityForAmounts(
            sqrtPriceX96,
            TickMath.getSqrtPriceAtTick(tickLower),
            TickMath.getSqrtPriceAtTick(tickUpper),
            params.baseToken < params.quoteAsset ? params.baseAmount : params.quoteAmount,
            params.baseToken < params.quoteAsset ? params.quoteAmount : params.baseAmount
        );
        if (liquidity == 0) revert ZeroLiquidity();

        (BalanceDelta delta,) = poolManager.modifyLiquidity(
            key,
            IPoolManager.ModifyLiquidityParams({
                tickLower: tickLower,
                tickUpper: tickUpper,
                liquidityDelta: int256(uint256(liquidity)),
                salt: params.pairId
            }),
            ""
        );

        result.amount0Used = _payNegative(key.currency0, delta.amount0());
        result.amount1Used = _payNegative(key.currency1, delta.amount1());
        _refundOrRevert(
            params.pairId,
            Currency.unwrap(key.currency0),
            params.baseToken < params.quoteAsset ? params.baseAmount : params.quoteAmount,
            result.amount0Used,
            params.refundTo
        );
        _refundOrRevert(
            params.pairId,
            Currency.unwrap(key.currency1),
            params.baseToken < params.quoteAsset ? params.quoteAmount : params.baseAmount,
            result.amount1Used,
            params.refundTo
        );

        result.positionId = nextPositionId++;
        result.poolId = PoolId.unwrap(key.toId());
        result.liquidity = liquidity;
        result.tickLower = tickLower;
        result.tickUpper = tickUpper;
        _positions[params.pairId] = Position({
            pairId: params.pairId,
            poolId: result.poolId,
            positionId: result.positionId,
            liquidity: liquidity,
            tickLower: tickLower,
            tickUpper: tickUpper,
            salt: params.pairId,
            currency0: Currency.unwrap(key.currency0),
            currency1: Currency.unwrap(key.currency1)
        });
        emit GraduationPositionLocked(params.pairId, result.poolId, result.positionId, liquidity);
    }

    function _intendedKey(LockParams memory params) internal view returns (PoolKey memory) {
        IPairRegistry.Pair memory pair = pairRegistry.getPair(params.pairId);
        if (pair.pairId != params.pairId || pair.baseToken == address(0) || pair.quoteAsset == address(0)) {
            revert PairNotFound();
        }
        if (pair.baseToken != params.baseToken || pair.quoteAsset != params.quoteAsset) revert TokenMismatch();
        return derivePoolKey(params.baseToken, params.quoteAsset);
    }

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

    function _refundOrRevert(bytes32 pairId, address token, uint256 provided, uint256 used, address refundTo) internal {
        uint256 cap = maxDust(token);
        if (used > provided) revert GraduationLeftover(token, used - provided, cap);
        uint256 leftover = provided - used;
        if (leftover > cap) revert GraduationLeftover(token, leftover, cap);
        if (leftover > 0 && refundTo != address(0)) {
            IERC20(token).safeTransfer(refundTo, leftover);
            emit GraduationDustRefunded(pairId, token, leftover, cap);
        }
    }
}
