# PairFi Swap on Robinhood Testnet

This standalone manual swap page uses an injected EVM wallet and Robinhood Testnet (46630). The wallet signs ERC-20 approvals and swaps. The app checks the configured factory, quoter, router and WETH, retrieves the pool from the factory, requires active liquidity and simulates the swap before sending. Minimum output and a two-minute deadline are enforced by the router.

The venue is the Uniswap V3 deployment from the [Jackpot Launchpad testnet records](https://docs.hood.mainnet.games/contracts.html): factory `0x09b6d850382787115969a2699f107f5a974c781b`, QuoterV2 `0x3e3d78f0e8d0b0b227c2261f407b7cda97126b9a`, SwapRouter02 `0xf4edb91d541dd1bde41cebbe72bf2d44492adca4`, WETH `0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e`. `npm run verify:venue` checks bytecode, `factory()` / `WETH9()`, `getPool`, pool balances, and QuoterV2 in both directions.

The default pair is WETH/tUSDG (`0xEef96f5d57F414b2fD73505fE777Af73137Ec7b1`) at fee 500, pool `0x5964D6621389BfB443E16A26908117F58fbcfcA7`. Both quote directions return a non-zero amount and the pool holds both tokens. The Uniswap V2 router `0x89e5DB8B5aA49aA85AC63f691524311AEB649eba` and factory `0x8bcEaA40B9AcdfAedF85AdF4FF01F5Ad6517937f` have no bytecode on chain 46630, so they are not used.

A funded round trip reads `PAIRFI_TESTNET_PRIVATE_KEY` from the environment and runs `npm run swap:roundtrip`. The script prints the address to fund and does not write the key.

## Fork evidence

`npm run test:fork` runs Playwright against an Anvil fork of `https://rpc.testnet.chain.robinhood.com` with chain id 46630. Those transactions are local fork evidence, not Robinhood testnet receipts. Start Anvil first:

```bash
anvil --fork-url https://rpc.testnet.chain.robinhood.com --chain-id 46630 --port 8545 --host 127.0.0.1
```

A buy from a wallet that only has native ETH wraps that ETH into WETH, then approves and swaps. The quote says so before confirm. If the wallet cannot cover the wrap plus 0.001 ETH of gas, the page tells the user to deposit ETH into the venue WETH.

## Deploy and fund

From this directory, with a Vercel token for a project that is not the main PairFi app:

```bash
npx vercel deploy --yes --token "$VERCEL_TOKEN"
```

Root Directory is this folder. No database or RPC secret is required. Then, with a key that is never committed:

```bash
export PAIRFI_TESTNET_PRIVATE_KEY=...
npm run swap:roundtrip
```

If the address has no test ETH or WETH, the script exits before sending and prints the address to fund. The test wallet needs test ETH for gas and the input ERC-20 balance. For WETH input, wrap test ETH in the venue's WETH before quoting.

## Local

Use Node 22. Run `npm ci` followed by `npm run dev`.

## Vercel

Import the repo into a separate Vercel project with Root Directory `trading-system/testnet` and Node 22. Deploy the testnet branch as a preview. The project uses the Vite output directory and does not require database or RPC secrets. Browser wallets supply RPC access.

## Acceptance

Use a funded test wallet to buy and sell the same test token. Save both confirmed transaction hashes and check the token balance changes in the testnet explorer. Also verify a wrong-network wallet, no pool for the selected fee, a rejected signature, and an expired quote.

Copilot and unattended trading remain in the parent paper terminal. This preview only exposes wallet-approved testnet swaps.
