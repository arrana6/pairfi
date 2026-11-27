/** Verified Uniswap V3 venue on Robinhood testnet. V2 router/factory from the main DApp have no bytecode here. */
export const VERIFIED_VENUE = {
  chainId: 46630,
  rpc: "https://rpc.testnet.chain.robinhood.com",
  explorer: "https://explorer.testnet.chain.robinhood.com",
  factory: "0x09b6d850382787115969a2699f107f5a974c781b",
  quoter: "0x3e3d78f0e8d0b0b227c2261f407b7cda97126b9a",
  router: "0xf4edb91d541dd1bde41cebbe72bf2d44492adca4",
  weth: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
  token: "0xeef96f5d57f414b2fd73505fe777af73137ec7b1",
  tokenSymbol: "tUSDG",
  tokenDecimals: 6,
  fee: 500,
  pool: "0x5964d6621389bfb443e16a26908117f58fbcfca7",
  label: "robinhood-testnet-v3.verified",
} as const;
