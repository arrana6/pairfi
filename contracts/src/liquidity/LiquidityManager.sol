// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {ProtocolControlled} from "../security/ProtocolControlled.sol";
import {ILiquidityManager} from "../interfaces/ILiquidityManager.sol";
import {IPairRegistry} from "../interfaces/IPairRegistry.sol";
import {IUniswapV2Factory, IUniswapV2Router02} from "../interfaces/IUniswapV2.sol";

/// @title LiquidityManager
/// @notice LEGACY / TESTNET Uniswap V2 graduation. Production target is V4LiquidityManager.
///         Receives graduation reserves from a bonding curve, creates (or reuses) the Uniswap V2 pool for the
///         pair, deposits the liquidity and holds the LP tokens forever.
///
///         Liquidity lock is enforced at the contract level: this contract has no function that can transfer
///         LP tokens out. Nobody — including the super admin — can remove graduated liquidity.
contract LiquidityManager is ProtocolControlled, ReentrancyGuard, ILiquidityManager {
    using SafeERC20 for IERC20;

    IPairRegistry public immutable pairRegistry;
    IUniswapV2Router02 public immutable router;
    IUniswapV2Factory public immutable uniswapFactory;
    address public immutable treasury;

    mapping(address => uint256) public override lockedLiquidity;
    mapping(address => mapping(address => address)) private _pools;

    event ResidualSwept(address indexed token, uint256 amount);

    error OnlyRegisteredCurve();
    error ZeroLiquidity();
    error CannotSweepLockedLiquidity();

    constructor(address accessManager_, address pairRegistry_, address router_, address treasury_)
        ProtocolControlled(accessManager_)
    {
        if (pairRegistry_ == address(0) || router_ == address(0) || treasury_ == address(0)) revert ZeroAddress();
        pairRegistry = IPairRegistry(pairRegistry_);
        router = IUniswapV2Router02(router_);
        uniswapFactory = IUniswapV2Factory(IUniswapV2Router02(router_).factory());
        treasury = treasury_;
    }

    function createPoolAndLock(address baseToken, address quoteAsset, uint256 baseAmount, uint256 quoteAmount)
        external
        nonReentrant
        returns (address pool)
    {
        if (!pairRegistry.isRegisteredCurve(msg.sender)) revert OnlyRegisteredCurve();
        if (baseAmount == 0 || quoteAmount == 0) revert ZeroLiquidity();

        IERC20(baseToken).safeTransferFrom(msg.sender, address(this), baseAmount);
        IERC20(quoteAsset).safeTransferFrom(msg.sender, address(this), quoteAmount);

        pool = uniswapFactory.getPair(baseToken, quoteAsset);
        if (pool == address(0)) {
            pool = uniswapFactory.createPair(baseToken, quoteAsset);
        }

        IERC20(baseToken).forceApprove(address(router), baseAmount);
        IERC20(quoteAsset).forceApprove(address(router), quoteAmount);

        // If a third party pre-seeded the pool at a different ratio, the router will only take the matching
        // proportion; the residual stays here and can be swept to the treasury. Arbitrage restores the price.
        (uint256 usedBase, uint256 usedQuote, uint256 lp) = router.addLiquidity(
            baseToken, quoteAsset, baseAmount, quoteAmount, 0, 0, address(this), block.timestamp
        );
        if (lp == 0) revert ZeroLiquidity();

        IERC20(baseToken).forceApprove(address(router), 0);
        IERC20(quoteAsset).forceApprove(address(router), 0);

        lockedLiquidity[pool] += lp;
        _pools[baseToken][quoteAsset] = pool;

        emit LiquidityCreated(pool, baseToken, quoteAsset, usedBase, usedQuote, lp, true);
    }

    /// @notice Sweep residual (non-LP) tokens left behind by ratio mismatches to the treasury.
    /// @dev LP tokens can never be swept: the pool address is rejected explicitly.
    function sweepResidual(address token) external onlyRole(accessManager.TREASURY_MANAGER_ROLE()) {
        if (lockedLiquidity[token] != 0) revert CannotSweepLockedLiquidity();
        uint256 bal = IERC20(token).balanceOf(address(this));
        if (bal == 0) return;
        IERC20(token).safeTransfer(treasury, bal);
        emit ResidualSwept(token, bal);
    }

    function poolFor(address baseToken, address quoteAsset) external view returns (address) {
        return _pools[baseToken][quoteAsset];
    }
}
