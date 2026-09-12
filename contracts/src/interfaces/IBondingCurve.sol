// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IBondingCurve {
    enum CurveState {
        UNINITIALIZED,
        ACTIVE,
        GRADUATING,
        GRADUATED
    }

    struct CurveInit {
        address factory;
        address pairRegistry;
        address assetRegistry;
        address feeManager;
        address liquidityManager;
        address v4LiquidityManager;
        address emergencyManager;
        address treasury;
        address baseToken;
        address quoteAsset;
        address creator;
        uint256 totalSupply;
        uint256 curveSupply;
        uint256 virtualQuote0;
        uint256 virtualToken0;
        uint256 graduationTarget;
    }

    event Buy(
        address indexed buyer,
        uint256 quoteIn,
        uint256 tokensOut,
        uint256 fee,
        uint256 realQuoteReserve,
        uint256 tokensSold
    );
    event Sell(
        address indexed seller,
        uint256 tokensIn,
        uint256 quoteOut,
        uint256 fee,
        uint256 realQuoteReserve,
        uint256 tokensSold
    );
    event GraduationReached(uint256 realQuoteReserve, uint256 tokensSold);
    event Graduated(address indexed ammPool, uint256 baseLiquidity, uint256 quoteLiquidity);
    event GraduationCompleted(
        bytes32 indexed pairId,
        bytes32 indexed poolId,
        uint256 positionId,
        address base,
        address quote,
        uint256 baseAmount,
        uint256 quoteAmount,
        uint24 fee,
        int24 tickSpacing,
        address hook,
        address locker
    );
    event CurvePaused(address indexed by);
    event CurveUnpaused(address indexed by);
    event CreatorFeesClaimed(address indexed creator, uint256 amount);
    event ProtocolFeesSwept(address indexed treasury, uint256 amount);
    event GraduationDustRecorded(
        bytes32 indexed pairId,
        address indexed baseToken,
        uint256 baseDust,
        address quoteAsset,
        uint256 quoteDust
    );

    function initialize(bytes32 pairId) external;
    function setPaused(bool paused_) external;

    function buy(uint256 quoteIn, uint256 minTokensOut, uint256 deadline) external returns (uint256 tokensOut);
    function sell(uint256 tokensIn, uint256 minQuoteOut, uint256 deadline) external returns (uint256 quoteOut);
    function graduate() external returns (address pool);
    function completeGraduation() external returns (address pool);

    function quoteBuy(uint256 quoteIn) external view returns (uint256 tokensOut, uint256 quoteUsed, uint256 fee);
    function quoteSell(uint256 tokensIn) external view returns (uint256 quoteOut, uint256 fee);
    function currentPrice() external view returns (uint256);

    function state() external view returns (CurveState);
    function paused() external view returns (bool);
    function baseToken() external view returns (address);
    function quoteAsset() external view returns (address);
    function realQuoteReserve() external view returns (uint256);
    function tokensSold() external view returns (uint256);
    function curveSupply() external view returns (uint256);
    function graduationTarget() external view returns (uint256);
    function ammPool() external view returns (address);
}
