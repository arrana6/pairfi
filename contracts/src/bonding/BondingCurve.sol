// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {IBondingCurve} from "../interfaces/IBondingCurve.sol";
import {IPairRegistry} from "../interfaces/IPairRegistry.sol";
import {IAssetRegistry} from "../interfaces/IAssetRegistry.sol";
import {IFeeManager} from "../interfaces/IFeeManager.sol";
import {ILiquidityManager} from "../interfaces/ILiquidityManager.sol";
import {IEmergencyManager} from "../interfaces/IEmergencyManager.sol";

/// @title BondingCurve
/// @notice Constant-product bonding curve with virtual reserves, denominated in an arbitrary quote asset.
///
///         price = (virtualQuote0 + realQuoteReserve) / (virtualToken0 - tokensSold)
///
///         The factory chooses virtualToken0 so that the curve sells exactly `curveSupply` tokens by the time
///         `graduationTarget` quote has been collected. When either condition is reached, trading stops and the
///         remaining supply plus all collected quote is migrated to an AMM pool by the LiquidityManager.
///
/// @dev Security properties:
///      - checks-effects-interactions everywhere, nonReentrant on every state-changing entry point
///      - SafeERC20 for all token movement; quote assets are treated as untrusted external contracts
///      - state moves to GRADUATED before any external call in graduate(), preventing double graduation
///      - no admin function can move user funds; the only privileged action is pause/unpause via the registry
contract BondingCurve is IBondingCurve, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 private constant BPS = 10_000;

    address public immutable factory;
    IPairRegistry public immutable pairRegistry;
    IAssetRegistry public immutable assetRegistry;
    IFeeManager public immutable feeManager;
    ILiquidityManager public immutable liquidityManager;
    IEmergencyManager public immutable emergencyManager;
    address public immutable treasury;

    address public immutable override baseToken;
    address public immutable override quoteAsset;
    address public immutable creator;

    uint256 public immutable totalSupply;
    uint256 public immutable override curveSupply;
    uint256 public immutable virtualQuote0;
    uint256 public immutable virtualToken0;
    uint256 public immutable override graduationTarget;

    bytes32 public pairId;
    CurveState public override state;
    bool public override paused;
    address public override ammPool;

    uint256 public override realQuoteReserve;
    uint256 public override tokensSold;
    uint256 public creatorFeesAccrued;
    uint256 public protocolFeesAccrued;
    uint256 public totalCreatorFeesClaimed;
    uint256 public totalProtocolFeesSwept;

    error OnlyFactory();
    error OnlyRegistry();
    error OnlyCreator();
    error AlreadyInitialized();
    error SupplyNotFunded(uint256 expected, uint256 actual);
    error CurveNotActive(CurveState state);
    error CurveNotGraduating(CurveState state);
    error MarketPaused();
    error TradingPausedGlobally();
    error QuoteAssetNotActive();
    error DeadlineExpired(uint256 deadline, uint256 nowTs);
    error ZeroAmount();
    error InsufficientOutput(uint256 minimum, uint256 actual);
    error InsufficientReserve();
    error NothingToClaim();

    constructor(CurveInit memory init) {
        factory = init.factory;
        pairRegistry = IPairRegistry(init.pairRegistry);
        assetRegistry = IAssetRegistry(init.assetRegistry);
        feeManager = IFeeManager(init.feeManager);
        liquidityManager = ILiquidityManager(init.liquidityManager);
        emergencyManager = IEmergencyManager(init.emergencyManager);
        treasury = init.treasury;
        baseToken = init.baseToken;
        quoteAsset = init.quoteAsset;
        creator = init.creator;
        totalSupply = init.totalSupply;
        curveSupply = init.curveSupply;
        virtualQuote0 = init.virtualQuote0;
        virtualToken0 = init.virtualToken0;
        graduationTarget = init.graduationTarget;
    }

    // ---------------------------------------------------------------------
    // Lifecycle
    // ---------------------------------------------------------------------

    /// @notice Called once by the factory after the full token supply has been transferred to this contract.
    function initialize(bytes32 pairId_) external {
        if (msg.sender != factory) revert OnlyFactory();
        if (state != CurveState.UNINITIALIZED) revert AlreadyInitialized();
        uint256 bal = IERC20(baseToken).balanceOf(address(this));
        if (bal != totalSupply) revert SupplyNotFunded(totalSupply, bal);
        pairId = pairId_;
        state = CurveState.ACTIVE;
    }

    /// @notice Pause/unpause is only reachable through the PairRegistry, which enforces RISK/EMERGENCY roles.
    function setPaused(bool paused_) external {
        if (msg.sender != address(pairRegistry)) revert OnlyRegistry();
        paused = paused_;
        if (paused_) emit CurvePaused(msg.sender);
        else emit CurveUnpaused(msg.sender);
    }

    // ---------------------------------------------------------------------
    // Trading
    // ---------------------------------------------------------------------

    function buy(uint256 quoteIn, uint256 minTokensOut, uint256 deadline)
        external
        nonReentrant
        returns (uint256 tokensOut)
    {
        _checkTradable(deadline);
        if (quoteIn == 0) revert ZeroAmount();
        if (!assetRegistry.isActiveQuote(quoteAsset)) revert QuoteAssetNotActive();

        uint256 quoteUsed;
        uint256 fee;
        (tokensOut, quoteUsed, fee) = quoteBuy(quoteIn);
        if (tokensOut == 0) revert ZeroAmount();
        if (tokensOut < minTokensOut) revert InsufficientOutput(minTokensOut, tokensOut);

        uint256 net = quoteUsed - fee;

        // effects
        realQuoteReserve += net;
        tokensSold += tokensOut;
        _accrueFees(fee);

        bool graduationReached = realQuoteReserve >= graduationTarget || tokensSold >= curveSupply;
        if (graduationReached) {
            state = CurveState.GRADUATING;
        }

        // interactions
        IERC20(quoteAsset).safeTransferFrom(msg.sender, address(this), quoteUsed);
        IERC20(baseToken).safeTransfer(msg.sender, tokensOut);

        emit Buy(msg.sender, quoteUsed, tokensOut, fee, realQuoteReserve, tokensSold);

        if (graduationReached) {
            pairRegistry.markGraduating(pairId);
            emit GraduationReached(realQuoteReserve, tokensSold);
        }
    }

    function sell(uint256 tokensIn, uint256 minQuoteOut, uint256 deadline)
        external
        nonReentrant
        returns (uint256 quoteOut)
    {
        _checkTradable(deadline);
        if (tokensIn == 0) revert ZeroAmount();
        if (tokensIn > tokensSold) revert InsufficientReserve();

        uint256 fee;
        (quoteOut, fee) = quoteSell(tokensIn);
        if (quoteOut == 0) revert ZeroAmount();
        if (quoteOut < minQuoteOut) revert InsufficientOutput(minQuoteOut, quoteOut);

        uint256 gross = quoteOut + fee;
        if (gross > realQuoteReserve) revert InsufficientReserve();

        // effects
        realQuoteReserve -= gross;
        tokensSold -= tokensIn;
        _accrueFees(fee);

        // interactions
        IERC20(baseToken).safeTransferFrom(msg.sender, address(this), tokensIn);
        IERC20(quoteAsset).safeTransfer(msg.sender, quoteOut);

        emit Sell(msg.sender, tokensIn, quoteOut, fee, realQuoteReserve, tokensSold);
    }

    /// @notice Migrate reserves to the AMM. Callable by anyone once the curve is GRADUATING — there is nothing
    ///         to gain from calling it since all parameters are fixed and liquidity is locked in the manager.
    function graduate() external nonReentrant returns (address pool) {
        if (paused) revert MarketPaused();
        if (emergencyManager.tradingPaused()) revert TradingPausedGlobally();
        if (state != CurveState.GRADUATING) revert CurveNotGraduating(state);

        // effects first: GRADUATED before any external call, so re-entry or replay can never graduate twice
        state = CurveState.GRADUATED;
        uint256 quoteAmount = realQuoteReserve;
        realQuoteReserve = 0;
        // everything not sold on the curve (LP reserve + rounding dust) becomes AMM liquidity
        uint256 baseAmount = totalSupply - tokensSold;

        // interactions
        IERC20(baseToken).forceApprove(address(liquidityManager), baseAmount);
        IERC20(quoteAsset).forceApprove(address(liquidityManager), quoteAmount);
        pool = liquidityManager.createPoolAndLock(baseToken, quoteAsset, baseAmount, quoteAmount);
        ammPool = pool;

        pairRegistry.recordGraduation(pairId, pool);
        emit Graduated(pool, baseAmount, quoteAmount);
    }

    // ---------------------------------------------------------------------
    // Fees
    // ---------------------------------------------------------------------

    function claimCreatorFees() external nonReentrant returns (uint256 amount) {
        if (msg.sender != creator) revert OnlyCreator();
        amount = creatorFeesAccrued;
        if (amount == 0) revert NothingToClaim();
        creatorFeesAccrued = 0;
        totalCreatorFeesClaimed += amount;
        IERC20(quoteAsset).safeTransfer(creator, amount);
        emit CreatorFeesClaimed(creator, amount);
    }

    /// @notice Push accrued protocol fees to the treasury. Permissionless: funds can only go to the treasury.
    function sweepProtocolFees() external nonReentrant returns (uint256 amount) {
        amount = protocolFeesAccrued;
        if (amount == 0) revert NothingToClaim();
        protocolFeesAccrued = 0;
        totalProtocolFeesSwept += amount;
        IERC20(quoteAsset).safeTransfer(treasury, amount);
        emit ProtocolFeesSwept(treasury, amount);
    }

    // ---------------------------------------------------------------------
    // Quotes
    // ---------------------------------------------------------------------

    /// @notice Simulate a buy. If the requested amount would overshoot the remaining curve supply, the returned
    ///         `quoteUsed` is the smaller amount actually needed and the caller is only charged that much.
    function quoteBuy(uint256 quoteIn) public view returns (uint256 tokensOut, uint256 quoteUsed, uint256 fee) {
        if (quoteIn == 0) return (0, 0, 0);
        (uint256 feeBps,,) = feeManager.getTradingFee();

        fee = (quoteIn * feeBps) / BPS;
        uint256 net = quoteIn - fee;

        uint256 vQ = virtualQuote0 + realQuoteReserve;
        uint256 vT = virtualToken0 - tokensSold;
        uint256 remaining = curveSupply - tokensSold;

        tokensOut = Math.mulDiv(vT, net, vQ + net);

        if (tokensOut >= remaining) {
            tokensOut = remaining;
            // net required to buy out the curve, rounded up so the invariant never under-collects
            net = Math.mulDiv(vQ, remaining, vT - remaining, Math.Rounding.Ceil);
            fee = feeBps == 0 ? 0 : Math.mulDiv(net, feeBps, BPS - feeBps, Math.Rounding.Ceil);
            quoteUsed = net + fee;
        } else {
            quoteUsed = quoteIn;
        }
    }

    function quoteSell(uint256 tokensIn) public view returns (uint256 quoteOut, uint256 fee) {
        if (tokensIn == 0 || tokensIn > tokensSold) return (0, 0);
        (uint256 feeBps,,) = feeManager.getTradingFee();

        uint256 vQ = virtualQuote0 + realQuoteReserve;
        uint256 vT = virtualToken0 - tokensSold;

        uint256 gross = Math.mulDiv(vQ, tokensIn, vT + tokensIn);
        if (gross > realQuoteReserve) gross = realQuoteReserve;

        fee = (gross * feeBps) / BPS;
        quoteOut = gross - fee;
    }

    /// @notice Spot price in quote units per 1e18 base token units.
    function currentPrice() external view returns (uint256) {
        uint256 vT = virtualToken0 - tokensSold;
        if (vT == 0) return 0;
        return Math.mulDiv(virtualQuote0 + realQuoteReserve, 1e18, vT);
    }

    function remainingSupply() external view returns (uint256) {
        return curveSupply - tokensSold;
    }

    function graduationProgressBps() external view returns (uint256) {
        if (graduationTarget == 0) return BPS;
        uint256 byQuote = (realQuoteReserve * BPS) / graduationTarget;
        uint256 bySupply = curveSupply == 0 ? BPS : (tokensSold * BPS) / curveSupply;
        uint256 p = byQuote > bySupply ? byQuote : bySupply;
        return p > BPS ? BPS : p;
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    function _checkTradable(uint256 deadline) internal view {
        if (block.timestamp > deadline) revert DeadlineExpired(deadline, block.timestamp);
        if (paused) revert MarketPaused();
        if (emergencyManager.tradingPaused()) revert TradingPausedGlobally();
        if (state != CurveState.ACTIVE) revert CurveNotActive(state);
    }

    function _accrueFees(uint256 fee) internal {
        if (fee == 0) return;
        (uint256 totalBps, uint256 creatorBps,) = feeManager.getTradingFee();
        uint256 creatorPart = totalBps == 0 ? 0 : (fee * creatorBps) / totalBps;
        creatorFeesAccrued += creatorPart;
        protocolFeesAccrued += fee - creatorPart;
    }
}
