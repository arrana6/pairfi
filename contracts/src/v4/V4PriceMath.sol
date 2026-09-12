// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

/// @title V4PriceMath
/// @notice Integer-only conversion from PairFi bonding-curve spot to Uniswap V4 sqrtPriceX96.
///         `quotePer1e18Base` is quote raw units per 1e18 base raw units (curve `currentPrice()`).
///         sqrtPriceX96 is always sqrt(amount1 / amount0) in raw token units after address sort.
library V4PriceMath {
    error InvalidPrice();

    /// @notice Encode sqrt(amount1 / amount0) * 2^96 without floating point.
    function encodeSqrtRatioX96(uint256 amount1, uint256 amount0) internal pure returns (uint160 sqrtPriceX96) {
        if (amount0 == 0 || amount1 == 0) revert InvalidPrice();
        // ratioX192 = amount1 * 2^192 / amount0  (512-bit intermediate via mulDiv)
        uint256 ratioX192 = Math.mulDiv(amount1, 1 << 192, amount0);
        uint256 sqrtX = Math.sqrt(ratioX192);
        if (sqrtX <= TickMath.MIN_SQRT_PRICE || sqrtX >= TickMath.MAX_SQRT_PRICE) revert InvalidPrice();
        sqrtPriceX96 = uint160(sqrtX);
    }

    /// @notice Derive the V4 opening price from the final curve spot and token address order.
    /// @dev 18/18 and 18/6 are both handled because `quotePer1e18Base` is already in quote raw units.
    function sqrtPriceX96FromCurvePrice(address baseToken, address quoteAsset, uint256 quotePer1e18Base)
        internal
        pure
        returns (uint160)
    {
        if (baseToken == quoteAsset) revert InvalidPrice();
        if (quotePer1e18Base == 0) revert InvalidPrice();
        if (baseToken < quoteAsset) {
            // currency0 = base, currency1 = quote → amount1/amount0 = quote/base
            return encodeSqrtRatioX96(quotePer1e18Base, 1e18);
        }
        // currency0 = quote, currency1 = base → amount1/amount0 = base/quote
        return encodeSqrtRatioX96(1e18, quotePer1e18Base);
    }

    function fullRangeTicks(int24 tickSpacing) internal pure returns (int24 tickLower, int24 tickUpper) {
        if (tickSpacing <= 0) revert InvalidPrice();
        tickLower = TickMath.minUsableTick(tickSpacing);
        tickUpper = TickMath.maxUsableTick(tickSpacing);
    }
}
