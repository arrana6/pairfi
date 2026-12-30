# Terminal Next RC2 — hosted acceptance handoff

Do not execute this plan in the local RC2 assembly.

The hosted acceptance plan runs only after a manual Preview deployment of exactly `0031d81e4a71da5c04decda1885176a8ec63c48b` on `integration/pairfi-terminal-next-preview-rc2-assembly`.
That commit's parent is `f55c4526065ae36ce7bd33dcb6193bffbf5014b7`.
Do not run hosted acceptance against `f55c452`. That previous RC is SUPERSEDED — DO NOT DEPLOY and is not a valid rollback target.
The included security fix is `0f350d376a3c42af12b0b2fa964719acd680f71d`.
The check matrix is `HOSTED_IMMUTABLE_PREVIEW_ACCEPTANCE_PLAN.md`.

This document records the compatibility constraints the RC2 candidate already satisfies. It does not invent Discovery, Agents, or Native URLs, bearers, a Privy JWKS URL, a domain, or an immutable Preview URL.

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

Mechanism when `VERCEL=1`, including when `PAIRFI_PREVIEW_LOCK_TRADING=false`:

- `GET /api/config` keeps the Native body and forces `previewLockTrading: true` when Native reports `false` or omits the field.
- Launch, Buy, Sell, graduation, and secondary-pair controls stay disabled for that forced flag and for a missing flag.
- The shared transaction writer refuses those function names before simulation, allowance, Permit2, `writeContract`, router execution, launch, or graduation.
- `NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK` is published into the client bundle only when the build sees `VERCEL=1`.

Local processes with `VERCEL` absent still honor `PAIRFI_PREVIEW_LOCK_TRADING`. A local `false` flag still reaches the signer.

## Environment

See `ENVIRONMENT_MANIFEST.json`.

DATABASE_URL required by Terminal Next hosted runtime: NO. Must not be opened.
AGENTS_DATABASE_URL required: NO. Must not be opened.
TRANSFER_DATABASE_URL, PAIRFI_NATIVE_DATABASE_URL, and DISCOVERY_DATABASE_URL: explicitly absent on the RC2 Preview scope.

## Privy origin

Historical alias, not confirmed assigned:

`https://pairfi-git-integration-pairfi-terminal-next-me-deb8.vercel.app`

Privy origin allowlist: USER_ACTION_REQUIRED.

## Stop line

No AWS change. No Oracle change. No Vercel change. No Privy change.
No remote database. No real RPC. No migration. No blockchain transaction.
No push. No deploy.
