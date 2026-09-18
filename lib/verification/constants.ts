import type { Address } from "viem";

export const ROBINHOOD_TESTNET_CHAIN_ID = 46630;
export const ROBINHOOD_MAINNET_CHAIN_ID = 4663;

export const TESTNET_RPC_URL = "https://rpc.testnet.chain.robinhood.com";
export const TESTNET_EXPLORER_ORIGIN = "https://explorer.testnet.chain.robinhood.com";
export const TESTNET_BLOCKSCOUT_API = `${TESTNET_EXPLORER_ORIGIN}/api`;
export const TESTNET_BLOCKSCOUT_V2 = `${TESTNET_EXPLORER_ORIGIN}/api/v2`;

export const PAIRFI_TOKEN_SOURCE = "src/tokens/PairFiToken.sol";
export const PAIRFI_TOKEN_NAME = "PairFiToken";
export const PAIRFI_TOKEN_FQN = `${PAIRFI_TOKEN_SOURCE}:${PAIRFI_TOKEN_NAME}`;

export const KNOWN_TOKEN_FACTORY = "0xdc171FCbCCbb478641f976409249Acb2ef4Fd617" as Address;
export const KNOWN_PAIRFI_FACTORY = "0x16E0362187c31a35eed7D46c41c0B66aDC3EBf49" as Address;

export const ERC1967_IMPLEMENTATION_SLOT =
  "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc" as const;
export const ERC1967_BEACON_SLOT =
  "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50" as const;

/** EIP-1167 runtime: `363d3d373d3d3d363d73` ++ implementation ++ `5af43d82803e903d91602b57fd5bf3` */
export const EIP1167_PREFIX = "363d3d373d3d3d363d73";
export const EIP1167_SUFFIX = "5af43d82803e903d91602b57fd5bf3";

export const SOLC_METADATA_CBOR_MARKER = "a264697066735822";
