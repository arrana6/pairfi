export const V4LiquidityManagerAbi = [
  {
    type: "event",
    name: "V4LiquidityPositionCreated",
    inputs: [
      { name: "pairId", type: "bytes32", indexed: true, internalType: "bytes32" },
      { name: "poolId", type: "bytes32", indexed: true, internalType: "bytes32" },
      { name: "positionId", type: "uint256", indexed: false, internalType: "uint256" },
      { name: "locker", type: "address", indexed: true, internalType: "address" },
      { name: "currency0", type: "address", indexed: false, internalType: "address" },
      { name: "currency1", type: "address", indexed: false, internalType: "address" },
      { name: "amount0", type: "uint256", indexed: false, internalType: "uint256" },
      { name: "amount1", type: "uint256", indexed: false, internalType: "uint256" },
      { name: "liquidity", type: "uint128", indexed: false, internalType: "uint128" },
      { name: "tickLower", type: "int24", indexed: false, internalType: "int24" },
      { name: "tickUpper", type: "int24", indexed: false, internalType: "int24" },
      { name: "sqrtPriceX96", type: "uint160", indexed: false, internalType: "uint160" },
    ],
    anonymous: false,
  },
] as const;
