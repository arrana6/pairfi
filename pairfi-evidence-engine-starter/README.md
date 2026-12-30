# PairFi Evidence Engine Starter — v0.1

## What this **actually** implements

A **read-only**, deterministic, fail-closed proof-of-concept for PairFi's evidence-backed market investigations:

- Typed Robinhood Chain mainnet (4663) V2/V4 market, swap and indexer checkpoint contracts.
- Freshness checks for indexer checkpoints **and** sampled safe chain head; `UNKNOWN` is not healthy.
- On-chain evidence identifiers keyed by `(chain, venue, pool, transaction hash, log index)`.
- Input guards for market identity, canonical block references, duplicate records, token decimals and quote asset consistency.
- Historical-coverage and window-age gates. Incomplete, unknown, or old history blocks a factual current-window report.
- Deterministic equal-window swap count and **quote-token volume** calculations using BigInt.
- Every computed finding contains an evidence ID and report-level reference integrity checks.
- Read-only `MarketEvidenceSource` interface for integrating with the existing indexer/API.
- No signer, private keys, RPC writes, autonomous decisions, or trading code.

## What this does **not** implement

- Live PairFi database adapter, API route, browser UI, worker scheduling or Prisma migrations.
- Wallet attribution, liquidity analysis, token security scoring, AI reasoning or external news.
- Verified on-chain finality by itself; that remains the job of the indexer/RPC adapter.
- Trade execution or any user-funded operations.
- USD valuations: quote-token activity must never be presented as dollar volume without a validated USD price path.

## First integration steps for Cursor

1. Place the `src/` files in a non-conflicting server-only location, e.g. `lib/intelligence/evidence/`, adjusting imports to match the repository.
2. Read real models in `prisma/schema.prisma`: `DiscoveredSwap`, `DiscoveredCandle`, `DiscoveryIndexerState`, `DiscoveryHistoryGap`, etc. Map actual indexed fields into `ActivitySnapshot`. **Do not guess field names**.
3. Confirm the decoder produces absolute quote-asset swap amounts for V2/V4 and timestamps backed by chain blocks. If that cannot be verified, don't mark the adapter supported.
4. Fetch a genuinely safe chain-head sample for chain 4663. Populate `safeHeadBlock` and `safeHeadObservedAtMs`. Never substitute process uptime or last swap time for freshness.
5. Use known indexed-history coverage and gap tracking. **Do not infer complete historical coverage solely because some swaps exist.** If source data cannot prove coverage, mark `unknown` and return BLOCKED.
6. Compare source retention (the earlier audit reported ~2-hour raw swap retention). Use 1-hour vs previous 1-hour for initial tests only if both windows are actually complete. Longer windows may need verified pre-aggregated metrics with independent provenance.
7. Persist an `Investigation`/`EvidenceRecord` only after schema review. `integration/prisma-fragment.example.prisma` is a *proposal*, not a migration.
8. Integrate as a separate **research-only** API route (e.g. `POST /api/intelligence/investigations`), authorize owner and rate-limit, then expose it beside the chart. Do not change existing execution routes.
9. Add contract-level and API-level tests against local fixtures and an actual read-only mainnet data source before advertising support.

## Local tests

```sh
npm run test
npm run demo
```

If the host repository already has TypeScript configured, the source may be imported directly with its existing build system. This standalone package requires Node 20+ and TypeScript with Node declarations. The original PairFi repo reported Next.js 16 / TypeScript; its own `pnpm` scripts should be used once integrated.

## Safety and correctness assumptions

- `lastIndexedBlock` corresponds to a verified canonical/accepted checkpoint. The sample does not revalidate block canonicality itself. Live adapters must implement reorg handling and finality rules.
- `safeHeadBlock` must come from an independently fetched, timestamped RPC safe-head sample, not the checkpoint itself.
- `current.coverage` and `previous.coverage` are explicit upstream guarantees; default to `unknown` when unsure.
- Events can have incomplete or misleading wallet semantics. `transactionHash` is an evidence pointer, **not proof of trader identity**.
- Quote-token raw amounts are decoded by verified venue-specific logic. This starter does not parse raw V2/V4 swap events.
- `id` values provide deterministic *references*, not cryptographic attestations or proof of authenticity.
- The calculations do not imply profitable trades or future price movement.

## Suggested integration quality gates

- No factual 'live market' findings with stale/unknown checkpoints or head state.
- Missing history blocks current-window claims.
- Invalid/duplicate swaps block the report.
- Every finding references real evidence records.
- API/auth/tenant isolation validated.
- Tests pass against fixed fixtures, edge cases, and controlled indexer recovery.
