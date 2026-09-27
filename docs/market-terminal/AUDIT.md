# Market terminal audit

Base: e2cb0ff67257ea6144ac8fbcee49a09117142976, remotely resolved before creating the isolated codex/market-terminal worktree.

## Identity and data coverage

Oracle retains unique marketKey and (chainId, venueId, poolId) constraints. No records were deleted. An indexed HYPERCAT sample contained different token addresses with the same symbol and genuine same-token V4 pools with different PoolIds, fees, tick spacings and hooks. One sampled HYPERCAT/WETH token had both a 1% no-hook pool and a 0.01% hooked pool. Addresses remain identity; homepage contract hints distinguish symbol collisions.

The live worker stayed PID 75057 with zero restarts during the audit. V2 catalog history is complete; V4 catalog history was about 61.35% complete. The V4 metric cursor had no continuous since watermark. The V2 cursor began 2026-09-24 15:02:47 UTC, less than 24 hours before the audit. Missing rolling metrics must remain unavailable.

A known live ingestion limitation marks a whole venue batch incomplete if any unknown/malformed pool event occurs. commitLiveWindow consequently skips stored candles for known pools in that batch. This task does not change or restart the worker. The read API can reconstruct a maximum 2,000 retained recent swaps into partial candles, without writes or historical RPC backfill. Charts explicitly label indexing/retention limits. Overlapping stored and reconstructed volumes are never added together.

## Presentation and queries

Homepage grouping precedes pagination in PostgreSQL. The selected pool uses reliable USD liquidity, then observed activity, and deterministic pool identity. Recent-volume priority is implemented in bounded search selection; homepage selection still uses activity after liquidity, so complete rolling-volume priority remains a limitation. New ranks pairs by on-chain pool creation, then independently picks the best available pool for headline metrics. V2 factory uniqueness avoids unnecessary within-V2 peer checks. No schema/index changes were made.

Raw V4 active liquidity L and V2 summed raw reserves are no longer exposed as token liquidity. Stored reserve snapshots, when present, are decimal-normalized. Missing TVL remains unavailable. Total supply and trade amounts are decimal-normalized; FDV uses price times total supply, and no circulating market cap is invented.

Search separates tokens, pairs and exact pools. It keeps native/external token namespaces separate, avoids repeated nested pair results, and marks counts as lower bounds when a bounded search may be truncated. Canonical quote addresses remain eligible even when many unrelated tokens share their symbols.

Lightweight Charts 5.2.1 was already installed. TradingView attribution/logo and the upstream notice are retained. Initial candle history is bounded; subsequent requests fetch a bounded recent tail and series.update refreshes the current candle/appends new ones. Quote and USD candles are selected using complete OHLC availability, including USDG prices equal to quote prices.

## Validation before deployment

- pnpm typecheck --incremental false: pass.
- pnpm lint: pass, two existing warnings in scripts/testnet-trading-proof.ts.
- Focused terminal and existing home-market checks: pass.
- Migration-free webpack build uses an unreachable dummy DATABASE_URL; no hosted migration script is run.
- Read-only 128 MiB acceptance: ten pages across All, Trending, New, Volume and Liquidity; no repeated address pairs within each board's first two pages.
- Two active V4 and two active V2 details: bounded recent trades and candles at 5m, 1h and 1d.
- Latest measured API-local peak RSS: 67.4 MiB (earlier full run 70.1 MiB).
- Latest API-local reads: homepage 580–2,296 ms; details 15–195 ms; candles 4–382 ms; HYPERCAT search 186 ms; HYPERCAT/USDG search 107 ms. The sub-2-second target is not met for every cold page.

The pre-existing hosted Preview already displayed an unavailable PairFi-native source before this task. Native data configuration, wallets, Neon, Railway and Production are outside this change. Hosted acceptance and final deployment identity are recorded separately.
