# Terminal integration — PairFi investigations

Current integrated branch state (HEAD overlay, not a replacement for Phase 7 prep history): [`PHASE7_INTEGRATED_CURRENT_STATE.md`](./PHASE7_INTEGRATED_CURRENT_STATE.md). Database isolation verification: [`DATABASE_ISOLATION_AND_MIGRATION_READINESS.md`](./DATABASE_ISOLATION_AND_MIGRATION_READINESS.md).

The Market Terminal worktree is not changed by this contract. The Terminal can call these read-only routes after the user session cookie used by agents is present.

## Launch an investigation

`POST /api/intelligence/investigations`

```json
{ "chainId": 4663, "venueId": "uniswap-v2", "poolId": "0x…", "windowMs": 3600000 }
```

`venueId` is `uniswap-v2` or `uniswap-v4`. `windowMs` defaults to one hour and must be from 5 minutes through 2 hours. Send `Idempotency-Key` to reuse a completed request. The API stores investigations only in the isolated local database named `pairfi_evidence_dev`, configured with `INTELLIGENCE_DATABASE_URL`. If that database is unavailable, the route returns 503 and does not pretend the report was saved. `POST /api/intelligence/investigations/:id/follow-up` is a stored-evidence lookup: `newResearch` is false.

`BLOCKED` means the engine refused a market fact. `FAILED` means the evidence source could not be read. A reachable database or RPC endpoint is not treated as current data. Raw swap findings require an independent safe-head sample, receipt-and-header block hashes, a Discovery metric cursor that covers the window, raw retention that still holds the swaps, and no invalidated proofs. Unknown coverage stays unknown. It is not reported as a history gap.

A missing `DiscoveryMetricBucket` inside a cursor whose `since` and `through` cover the bucket, and whose market `metricsSince` is at or before the bucket, is a verified interval with no swaps. A missing candle is not missing blockchain history. `DiscoveryIndexerState.safeBlock` is not the chain head. `DiscoveredSwap` does not store a block hash. A caller-supplied hash is not accepted.

Proofs are checked in pages of 8, at most 5 pages per request, with a short delay between pages. Completed proofs are stored on `proofProgress`. Sending the same `Idempotency-Key` again resumes that run instead of repeating the RPC calls. The window is not verified while `proofProgress.done` is false or `proofProgress.invalidated` is greater than zero. Reading a saved report rechecks stored block hashes against current canonical headers and withholds findings whose hashes changed.

## Progress and retrieval

The report `stages` array is the progress record. Names include `validate-market`, `collect-observations`, `verify-proofs`, `freshness`, `specialists`, `verify`, `assemble`, and `save`. A stage status is `ok`, `blocked`, `skipped`, or `failed`. This version finishes one proof page inside the request. `proofProgress` carries the cursor for the next page.

- `GET /api/intelligence/investigations` lists the signed-in owner's reports.
- `GET /api/intelligence/investigations/:id` returns one report.
- `GET /api/intelligence/investigations/:id/evidence` returns the stored evidence snapshot.

Another owner receives 404. Requests without a session receive 401.

## Follow-up research

`POST /api/intelligence/investigations/:id/follow-up`

```json
{ "question": "What quote volume was verified?" }
```

The answer repeats stored verified findings and their evidence ids. It does not create new market facts, dollar values, or trader claims.

## Monitoring rules

`POST /api/intelligence/monitoring`

```json
{ "chainId": 4663, "venueId": "uniswap-v2", "poolId": "0x…", "kind": "indexer-not-healthy" }
```

`kind` may also be `quote-volume-change-bps` with `thresholdBps`. `POST /api/intelligence/monitoring/:id/evaluate` with `{ "investigationId": "…" }` compares one stored report with one stored rule for the same owner. Evaluation does not trade or sign. Automatic evaluation is not activated by Next.js or by importing the worker module. `MarketMonitoringRule` stores the rule only: it has no lease, cursor, or last-run column. Do not attach this route to the agents strategy scheduler. The optional worker under `scripts/intelligence/monitoring-worker.ts` is a separate process, disabled unless `PAIRFI_MONITORING_WORKER_ENABLED=1`, not started by Next.js, limited to a bounded batch, and coordinated by durable lease tables in `pairfi_evidence_dev` only (migration source must be applied before a real run). Until an operator intentionally enables and starts that worker after the lease migration, callers use the owner-scoped evaluate route. A quote-volume trigger counts only a `VERIFIED` finding. An indexer status other than `HEALTHY` is a freshness trigger, not a token-risk fact. Honest freshness/coverage checks refuse to treat incomplete evidence as a confirmed token-risk or volume fact.

## Report fields the chart can render

Use `summary`, `sections`, `positiveObservations`, `negativeObservations`, `contradictions`, `dataQuality`, `confidence`, `limitations`, and `monitoringSuggestions`. Open `evidence` for block, transaction, and log references. Separate `classification` values `onchain-fact`, `calculation`, and `third-party-observation`. This engine does not emit an AI interpretation as a fact.

## Enable a local read-only Discovery reader

Set `PAIRFI_INTELLIGENCE_DISCOVERY=readonly` and `DISCOVERY_DATABASE_URL` to a local read-only login. The database name may be `pairfi_discovery`, `pairfi_discovery_fixture`, or the local development database `pairfi` when Discovery tables live there. The login must not be a superuser, and the session runs with `default_transaction_read_only=on`. The reader runs `SELECT` only. It does not start an indexer or write Discovery rows. Investigation rows stay in `pairfi_evidence_dev`. A cursor row or an empty `DiscoveryHistoryGap` table does not prove contiguous history.

The reader selects `DiscoveredMarket`, `DiscoveredAsset`, `DiscoveryIndexerState.lastBlock`, `DiscoveryMetricCursor`, `DiscoveredSwap`, `DiscoveryMetricBucket`, `DiscoveredCandle`, and `LiquiditySnapshot`. It samples a safe head with `eth_blockNumber` and `eth_getBlockByNumber`, then checks swap identity with `eth_getTransactionReceipt` and the matching header. Candle volume is not treated as quote-raw, and V4 liquidity is not reported as TVL.

Authentication is the existing agent session. Requests without a session receive 401. Freshness requires the indexer checkpoint and the independent safe-head sample to be under two minutes old and no more than 32 blocks apart. Older or missing samples block specialist findings.

## Evidence database migration

Investigation tables belong only in the isolated Evidence database `pairfi_evidence_dev`, selected by `INTELLIGENCE_DATABASE_URL`. In this worktree that listener is `127.0.0.1:54329`. The table SQL is `prisma/migrations/20261123130000_market_investigations/migration.sql`. An older comment in that file mentions an agents database; that is not the target. Do not apply the file to Discovery (`pairfi` or `pairfi_discovery`), Agents, Native, Preview, or production. This note does not run a migration. Do not run `prisma migrate deploy`, `prisma db push`, or `pnpm db:migrate` against those databases to install investigation tables. A storage timeout on lookup, list, or save returns 503 and does not start a second write. The caller may repeat the same `Idempotency-Key`; a committed report is returned instead of being inserted again.

## Hosted intelligence

Preview and Production are not an intelligence deployment. `VERCEL=1` makes `intelligenceDatabaseUrl` and `discoveryReadUrl` throw before a pool or socket. The investigation routes then return 503. Vercel must not receive `INTELLIGENCE_DATABASE_URL`, `DISCOVERY_DATABASE_URL`, or `AGENTS_DATABASE_URL`. This note does not change hosted environment variables and does not claim those routes succeed on HTTPS.

A later hosted path keeps the browser on the app's HTTPS origin. The owner remains the verified session subject from `readAgentOwnerId`. Application-side BFF transport lives under `lib/intelligence/hosted/**` and stays unconfigured by default (`PAIRFI_INTELLIGENCE_API_URL` + `PAIRFI_INTELLIGENCE_API_TOKEN`). A separate backend, not the Vercel function, would hold the database URLs and would authenticate the app with that service credential. Discovery reads would stay on the Discovery database with the SELECT-only role. Investigation rows would stay on `pairfi_evidence_dev`. Missing backend endpoints or credentials fail closed with an explicit unavailable response. Trading and signing stay off. This note does not claim a working hosted intelligence deployment.
