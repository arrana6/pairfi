/**
 * Minimum Universal Router ABI used by PairFi V4 routing.
 * Source: verified Robinhood 4663 deployment 0x8876789976decbfcbbbe364623c63652db8c0904
 * (Uniswap/universal-router tag 2.1.1 / Uniswap/contracts commit 023196a).
 */
export const UniversalRouterAbi = [
  {
    type: "function",
    name: "execute",
    stateMutability: "payable",
    inputs: [
      { name: "commands", type: "bytes" },
      { name: "inputs", type: "bytes[]" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "poolManager",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "error",
    name: "TransactionDeadlinePassed",
    inputs: [],
  },
  {
    type: "error",
    name: "ExecutionFailed",
    inputs: [
      { name: "commandIndex", type: "uint256" },
      { name: "message", type: "bytes" },
    ],
  },
] as const;
