# Terminal Next — hosted acceptance handoff

Do not execute this plan in the local RC assembly.

The existing hosted acceptance plan runs only after a manual Preview deployment of this RC.
This document records the compatibility constraints the RC already satisfies.

## Architecture

Browser → Vercel server routes → Agents API → Native API and Discovery API.

No browser database. No hosted Prisma or Postgres fallback for Ask or DYOR.

## Chain and market identity

- Native chain: `46630`. Venue `pairfi-native`. Pool id is the exact pool address.
- Discovery chain: `4663`. Venues `uniswap-v2` and `uniswap-v4` only.
- V2 pool id is an address. V4 pool id is a bytes32 `PoolId`.
- Do not select a market by token symbol or by using one chain's token address on the other chain.
- Ask and DYOR keep chain, venue, pool id, market key, base, quote, selected side, and window.

## Windows

Accepted research windows: `1h`, `6h`, `24h`, `7d`.
`15m` remains rejected for Ask and ask-v1 DYOR.
Chart candles and agent schedules that already use 15m are separate and unchanged.

## Formats

- No `format`, or `format=legacy`: legacy DYOR shape.
- `format=ask-v1`: ask-v1 report.
- Ask research calls `format=ask-v1` through the server route.
- Old callers are not forced onto ask-v1.

## Trading safety

Hosted acceptance blockchain transactions: ZERO.

Forbidden during hosted acceptance:

- Launch
- Buy
- Sell
- graduation
- secondary pair creation
- any wallet transaction

Mechanism: `previewLockTrading()` returns true whenever `VERCEL=1`, including when the inherited Preview value is false.
Launch, Buy, Sell, graduation, and secondary-pair controls read that flag and stay disabled.
Local processes still honor `PAIRFI_PREVIEW_LOCK_TRADING` so local trading proofs are unchanged.

## Environment

See `ENVIRONMENT_MANIFEST.json`.

DATABASE_URL required by Terminal Next hosted runtime: NO.
AGENTS_DATABASE_URL required: NO.

## Privy origin

Historical alias, not confirmed assigned:

`https://pairfi-git-integration-pairfi-terminal-next-me-deb8.vercel.app`

Privy origin allowlist: USER_ACTION_REQUIRED.

## Stop line

No AWS change. No Oracle change. No Vercel change. No Privy change.
No remote database. No real RPC. No migration. No blockchain transaction.
No push. No deploy.
