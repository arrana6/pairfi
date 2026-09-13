// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice LOCAL FORK ONLY. Universal Router v2.1.1 exact-input encoding.
///         Structs from Uniswap/universal-router tag 2.1.1 (briefcase 023196a IV4Router).
///         Not a production PairFi contract.

import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

library V4UniversalRouterEncode {
    uint8 internal constant V4_SWAP = 0x10;
    uint8 internal constant SWAP_EXACT_IN_SINGLE = 0x06;
    uint8 internal constant SETTLE_ALL = 0x0c;
    uint8 internal constant TAKE_ALL = 0x0f;

    struct ExactInputSingleParams {
        PoolKey poolKey;
        bool zeroForOne;
        uint128 amountIn;
        uint128 amountOutMinimum;
        uint256 minHopPriceX36;
        bytes hookData;
    }

    function exactInputSingle(
        PoolKey memory poolKey,
        bool zeroForOne,
        uint128 amountIn,
        uint128 amountOutMinimum,
        address tokenIn,
        address tokenOut
    ) internal pure returns (bytes memory commands, bytes[] memory inputs) {
        bytes memory actions = abi.encodePacked(bytes1(SWAP_EXACT_IN_SINGLE), bytes1(SETTLE_ALL), bytes1(TAKE_ALL));
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(
            ExactInputSingleParams({
                poolKey: poolKey,
                zeroForOne: zeroForOne,
                amountIn: amountIn,
                amountOutMinimum: amountOutMinimum,
                minHopPriceX36: 0,
                hookData: ""
            })
        );
        params[1] = abi.encode(tokenIn, uint256(amountIn));
        params[2] = abi.encode(tokenOut, uint256(amountOutMinimum));
        commands = abi.encodePacked(bytes1(V4_SWAP));
        inputs = new bytes[](1);
        inputs[0] = abi.encode(actions, params);
    }
}
