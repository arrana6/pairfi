/**
 * Minimum Uniswap V4 PoolManager surface for PairFi swap indexing.
 * Event signature is from pinned v4-core `IPoolManager.sol` (not Uniswap V3).
 *
 * Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1,
 *      uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)
 */
export const PoolManagerAbi = [
  {
    type: "event",
    name: "Swap",
    inputs: [
      { name: "id", type: "bytes32", indexed: true },
      { name: "sender", type: "address", indexed: true },
      { name: "amount0", type: "int128", indexed: false },
      { name: "amount1", type: "int128", indexed: false },
      { name: "sqrtPriceX96", type: "uint160", indexed: false },
      { name: "liquidity", type: "uint128", indexed: false },
      { name: "tick", type: "int24", indexed: false },
      { name: "fee", type: "uint24", indexed: false },
    ],
  },
] as const;
