# PairFi Swap on Robinhood Testnet

This standalone manual swap page uses an injected EVM wallet and Robinhood Testnet (46630). The wallet signs ERC-20 approvals and swaps. The app checks the configured factory, quoter, router and WETH, retrieves the pool from the factory, requires active liquidity and simulates the swap before sending. Minimum output and a two-minute deadline are enforced by the router.

The initial venue is the V3 deployment listed in the [Jackpot Launchpad deployment records](https://docs.hood.mainnet.games/contracts.html). Its addresses are deliberately kept separate from the PairFi paper venue. Use the contract address of a test token with active liquidity against the venue's WETH and select its fee tier. The test wallet needs test ETH for gas and the input ERC-20 balance. For WETH input, wrap test ETH in the venue's WETH before quoting.

## Local

Use Node 22. Run `npm ci` followed by `npm run dev`.

## Vercel

Import the repo into a separate Vercel project with Root Directory `trading-system/testnet` and Node 22. Deploy the testnet branch as a preview. The project uses the Vite output directory and does not require database or RPC secrets. Browser wallets supply RPC access.

## Acceptance

Use a funded test wallet to buy and sell the same test token. Save both confirmed transaction hashes and check the token balance changes in the testnet explorer. Also verify a wrong-network wallet, no pool for the selected fee, a rejected signature, and an expired quote.

Copilot and unattended trading remain in the parent paper terminal. This preview only exposes wallet-approved testnet swaps.
