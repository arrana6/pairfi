/**
 * Universal Router v2.1.1 command / V4 action constants.
 * Derived from the verified Robinhood 4663 briefcase
 * (Uniswap/universal-router tag 2.1.1, Uniswap/contracts 023196a):
 * - contracts/libraries/Commands.sol
 * - lib/v4-periphery/src/libraries/Actions.sol
 * Do not mix with v2.0 or v2.2 encodings.
 */
export const UR_COMMAND = {
  V4_SWAP: 0x10,
} as const;

export const V4_ACTION = {
  SWAP_EXACT_IN_SINGLE: 0x06,
  SETTLE_ALL: 0x0c,
  TAKE_ALL: 0x0f,
} as const;

export const PAIRFI_LAUNCHED_TOKEN_DECIMALS = 18;
export const V4_DEADLINE_SECONDS = 600;
export const PERMIT2_ALLOWANCE_TTL_SECONDS = 3600;
export const UINT160_MAX = (1n << 160n) - 1n;
export const UINT48_MAX = (1n << 48n) - 1n;

export const V4_ROUTING_METADATA_UNAVAILABLE = "V4 routing metadata unavailable";
export const V4_ROUTE_MISMATCH = "V4 route invalid — reconstructed pool does not match the indexed pool.";
export const V4_WRONG_CHAIN = "Switch to Robinhood Chain to trade this V4 market.";
export const V4_FEATURE_DISABLED = "V4 trading is not enabled.";
export const V4_UNSUPPORTED_ROUTER = "Uniswap V4 router is not configured for this network.";
