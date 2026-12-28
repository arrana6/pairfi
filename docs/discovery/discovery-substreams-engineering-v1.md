# Discovery Substreams engineering and validation v1

Agent 4 local engineering only. Isolated worktree `/Users/arcrypto/Documents/Projects/pairfi-dexomo-substreams` on branch `feat/dexomo-substreams-engineering`, created from accepted offline baseline `6ae758d`. Agent 1 consolidation worktree, search worktree, and other agent branches were not modified.

This note does not reorder the existing engineering ledger. It does not authorize live streams, credential retrieval, writer activation, production staging, or paid upgrades.

Status language:

- **Documented**: public provider or Substreams docs, not exercised here.
- **Offline-tested**: fixture or disposable PostgreSQL proof in this worktree.
- **Live-verified**: none in this pass.
- **Production-ready**: none in this pass.

## Existing implementation inventory

Already present at `6ae758d` and not repeated:

- Shared fixture normalizer `normalizeSubstreamsWindow` used by Graph and Pinax.
- Fail-closed live stream, sink, and hosted-store refusal.
- Pinax Sepolia Substreams refusal.
- Receipt-unproven Substreams records; dummy receipts stay unproven.
- Capability contracts: historical unprobed, live unavailable.
- Graph quota: 7M processed blocks, 5 GiB egress, 5 workers, 2 streams.
- Pinax Free shared `$25` ledger for RPC, Substreams blocks, and egress.
- In-memory and disposable PostgreSQL staging, authenticated receiver, fenced writer consume.
- Coverage ledger, health, failover, and checkpoint preservation.
- `pnpm validate:discovery-provider-independence` cases 15, 16, and 18.

Adapters still cannot write canonical tables. The fenced writer remains the sole canonical mutator.

## Remaining gaps found at baseline

- No shared extraction package or filtered venue-log pass.
- No provider transport, auth-handle, cursor, replay, disconnect, or undo session.
- No local processed-block versus source-block accounting.
- No Substreams-specific offline tests for reconnect, undo, quota envelope, or disposable staging writes.
- No compiled `.spkg`. Substreams CLI and Rust toolchain are not installed and were not installed.
- Graph Market endpoint was previously undocumented in code.

## Shared architecture

One package, `dexomo-discovery-filtered-v1`, serves Graph and Pinax.

```text
Shared filtered package
  -> provider transport descriptor (Graph or Pinax)
  -> offline session: cursor, replay, undo, quota, envelope
  -> existing normalizeSubstreamsWindow
  -> MemoryIngestStaging or disposable PgIngestStaging
  -> later fenced writer consume after independent verification
```

The package emits headers for every block, including empty blocks, plus discovery logs:

- V2 factory `PairCreated`; pair `Swap`, `Sync`, `Mint`, `Burn`
- V3 factory `PoolCreated`; pool `Swap`, `Mint`, `Burn`
- V4 PoolManager `Initialize`, `Swap`, `ModifyLiquidity`

Creation logs are accepted only from the registered factory or PoolManager. Pair and pool event topics are kept without inventing pool addresses. Decoding stays in the existing writer path.

Start blocks remain the registered proven values:

- V2 factory `8928`
- V4 PoolManager `9070`
- V3 start block remains `null`. Extraction refuses an invented V3 start.

Historical extraction should use one shared pass. Separate V2/V3/V4 streams are expected to reprocess the same source blocks. For 1,000 source blocks the offline estimator expects about 1,000 processed blocks shared versus 3,000 separate. Actual billing multipliers remain unverified.

Provider-specific code is limited to endpoint, auth handle, quota ledger, and network availability. Graph and Pinax share extraction, cursor encoding, session handling, and normalized output.

## Implemented in this pass

- `lib/discovery/ingest/substreams/package.ts`
- `lib/discovery/ingest/substreams/extract.ts`
- `lib/discovery/ingest/substreams/cursor.ts`
- `lib/discovery/ingest/substreams/session.ts`
- `lib/discovery/ingest/substreams/transport.ts`
- `lib/discovery/ingest/substreams/billing.ts`
- `scripts/validate-discovery-substreams.ts`
- `pnpm validate:discovery-substreams`

Live transport remains refused. Credential file reads are refused. Session writes staging only. Payload validation happens before quota commit. Replay of an already seen block does not rewind the session cursor. Undo orphans durable staging rows above the last valid hash, including after a resumed session, records a coverage gap, and refuses to rewind a preserved checkpoint. Graph processed-block and egress ledgers are shared across sessions. Pinax continues to use the shared `$25` ledger. Staging checkpoints themselves still refuse rewind, matching Agent 1's durable staging contract.

## Offline validation

`pnpm validate:discovery-substreams` passed:

- shared package and registry start-block preservation
- filtered extraction completeness, including empty blocks and unrelated-log drop
- shared versus separate pass estimates
- duplicate delivery, disconnect/reconnect, fork undo after resume, checkpoint preservation
- malformed payload without quota charge, shared Graph quota across sessions, envelope exhaustion, canonical-write refusal
- unproven receipts remain fail-closed at writer consume
- local envelope enforcement description
- disposable PostgreSQL 16 staging write and duplicate replay on port 55442, database `dexomo_ingest_staging_test`

`pnpm validate:discovery-provider-independence` still passed all 21 cases.

These results are offline-tested. They are not live-verified.

## Provider capability comparison

| Item | The Graph Market | Pinax |
| --- | --- | --- |
| Robinhood mainnet | Documented Extended Full Archive, `eip155:4663` | Documented Extended Substreams |
| Documented endpoint | `mainnet.robinhood.streamingfast.io:443` via StreamingFast on The Graph Market | `robinhood.substreams.pinax.network:443` |
| Robinhood Sepolia Substreams | Documented unavailable on Graph registry listings | Documented RPC only; Substreams refused |
| Free allocation | 7M processed blocks, 5 GiB egress, 5 workers, 2 streams, no extra usage | `$25` shared monthly usage, cutoff |
| Paid reference | Scaling `$100`, 155M blocks, 500 GiB, overage `$3`/M blocks and `$175`/TiB | `$1.75`/M processed blocks, `$150`/TiB egress |
| Workers | Plan worker cap documented | Free: 5 workers per stream, fixed; header ignored |
| Processed block | Blocks the request causes the service to process; cached reruns cheaper | Blocks modules actually execute, including back-processing; cache hits not counted |
| Egress | Plan GiB | Uncompressed protobuf before gRPC compression |
| Shared package | Yes | Yes |
| Live stream | Unauthorized | Unauthorized |
| Live completeness | Unverified | Unverified |

November 2026 Graph Market figures documented about 24.0M new Robinhood blocks and 108 ms average block time. Combined free Substreams still cannot cover that growth plus full history.

## Bounded live-test proposals — not authorized

Do not execute until a later approval names provider, credential handle, package hash, start block, stop block, processed-block cap, egress cap, time cap, and cost cap.

Public docs bill processed blocks and egress, not source-range length. Processed blocks are documented as module execution over blocks, including history before the requested start, and can multiply by execution stages. `--stop-block` is exclusive and bounds delivered chain range only.

A bounded probe can reduce risk, but the proposed envelopes are not hard-enforceable from documented CLI flags alone. A later authorized run would still need all of the following:

1. Development mode, not production mode.
2. Explicit start and exclusive stop blocks.
3. Module `initialBlock` equal to the request start block. Otherwise Substreams back-processing can bill history before the requested range.
4. `--limit-processed-blocks` set to the envelope cap. The CLI default is 10,000, which would not enforce 1,000 or 100. Docs describe this as a preflight estimate reject, not a mid-stream kill.
5. Local processed-block and egress counters, including replay. Progress messages count as egress. There is no documented max-egress flag.
6. `--max-retries 0`.
7. An external process timeout. There is no documented `substreams run` wall-clock timeout.
8. No `substreams estimate` sample unless that sample is inside the same caps.
9. Paid upgrade refused.

Pinax Free 1-worker request is not enforceable: docs say Free workers are fixed at 5 per stream and the header is ignored. Graph Market Free honor of a 1-worker request is unverified. Pinax Free concurrent-stream cap is documented as 10 per team; one stream is only a client choice.

### The Graph

| Bound | Proposed |
| --- | --- |
| Source window | 1,000 contiguous finalized mainnet blocks, start = module initialBlock |
| Processed blocks | 1,000 local cap, including replay |
| Egress | 16 MiB observed uncompressed or received bytes, abort |
| Workers / streams | Request 1 / 1 |
| Time | 10 minutes |
| Mode | development |
| Spend | `$0`, Free plan only |

Risk-reducing local controls: exclusive start/stop, `--limit-processed-blocks 1000`, retries 0, one client stream, external timeout, local counters, development mode, initialBlock alignment. These do not prove a hard 1,000 processed-block, 16 MiB, 1-worker, or 10-minute provider stop. Graph Free has no published overage; exact cutoff mechanics remain unverified. Actual processed-block multiplier remains unverified.

### Pinax

| Bound | Proposed |
| --- | --- |
| Source window | 100 contiguous finalized mainnet blocks, start = module initialBlock |
| Processed blocks | 100 local cap, including replay |
| Egress | 4 MiB |
| Workers / streams | Request 1 / 1; Free may still run 5 workers |
| Shared allowance | 10,000 usd-micro (`$0.01`), coordinated with Agent 1 because RPC shares the `$25` ledger |
| Time | 10 minutes |
| Spend | `$0` paid; included credit only |

100 processed blocks at `$1.75`/M is 175 usd-micro if the 1:1 assumption holds. Four MiB egress is negligible at `$150`/TiB if billed units stay at those figures. Back-processing, stages, 5 fixed workers, retries, or shared RPC use can exceed `$0.01`. The `$0.01` cap is a local usd-micro ceiling, not a Pinax plan setting. Pinax Free cutoff is the shared `$25` monthly allowance, checked about once a minute, with usage lag of a few minutes, so local abort is required. A later authorized run would also need `--limit-processed-blocks 100`.

## Integration handoff for Agent 1

- Consume only `NormalizedBlockRecord` rows from staging.
- Keep `receiptsPresent` false unless covering receipt evidence exists.
- Keep verification RPC as the completeness and header authority.
- Do not treat Substreams cursors as `DiscoveryIndexerState`.
- Staging checkpoint rewind remains refused; undo orphans staged rows and records gaps.
- V3 historical start remains unproven.
- Writer flags and production staging flags stay false.
- Pinax RPC and Substreams share one `$25` ledger. Agent 1 owns Pinax RPC testing.

## Remaining blockers and approvals

- Toolchain approval to install Substreams CLI / Rust and compile the shared package.
- Live Graph validation approval under the envelope above.
- Live Pinax validation approval, coordinated with Agent 1 on shared credit.
- Confirmation of Graph Free cutoff behavior under an actual stream.
- Measurement of processed-block multipliers, including stage count, store backfill, and Pinax Free 5-worker execution.
- Confirmation whether Graph Market honors `X-Substreams-Parallel-Workers: 1`.
- Confirmation whether `--limit-processed-blocks` can still be exceeded after a request is accepted.
- Independent completeness versus verification RPC.
- Production staging migration, receiver activation, and writer start remain later approvals.

No live Substreams session, RPC probe, credential retrieval, sink, webhook, production write, push, or deployment was performed.
