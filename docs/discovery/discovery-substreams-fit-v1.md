# Discovery Substreams fit v1

Offline investigation only. No Substreams CLI was installed. No authentication, live stream, sink, or hosted store was started.

## Fit with the existing architecture

Substreams can sit behind the same normalized ingest path already used by Alchemy, QuickNode, Goldsky, and the self-hosted stub:

```text
graph-substreams fixture adapter -> in-memory staging -> offline writer consumer
                                                      |
                                                      +--> verification headers
                                                      +--> existing V2/V3/V4 decoders
```

The fenced writer remains the sole canonical mutator. Substreams output is not canonical proof and is not verified liquidity.

## Shared V2/V3/V4 module

A shared module can extract, in one pass over each processed block:

- block number, hash, parent hash, and timestamp
- transaction and log identities
- V2 `PairCreated`, swap, mint, and burn
- V3 `PoolCreated`, swap, mint, and burn
- V4 `Initialize`, swap, and `ModifyLiquidity`
- coverage and reorg signals: contiguous block numbers, parent linkage, and undo/reorg markers if the provider emits them

Shared processing can reduce duplicate billable block consumption versus three independent venue streams, because The Graph and Pinax bill processed blocks. This reduction is an architectural expectation. Actual processing multipliers remain unverified.

The complete raw archive should not be transferred. The module should emit filtered venue logs plus the headers required to prove empty blocks.

## Adapter contract validated offline

`lib/discovery/ingest/adapters/graph-substreams.ts` normalizes fixture windows into the reviewed `NormalizedBlockRecord`.

Fail-closed rules:

- live stream flag is refused
- empty windows and missing header fields are refused
- `receiptsPresent` stays false unless fixture receipts cover the full log identity of the block logs
- missing `logs`, dummy receipts, and non-contiguous windows are refused or left unproven
- empty blocks remain receipt-unproven without independent verification
- unauthorized stream, sink, or hosted-store activation is refused
- historical and live capabilities stay unprobed or unavailable until a later approval

Offline validation compared Substreams fixture content fingerprints with Alchemy fixtures for the same window.

## Quota

Documented free Graph Substreams allocation:

- 7 million processed blocks/month
- 5 GiB egress/month
- 5 parallel workers
- 2 concurrent streams
- hard cutoff when quota is exhausted
- monthly reset

The local quota ledger records processed-block and concurrency limits. Egress accounting is designed but not live-measured. Pinax has a fixture Substreams adapter and shares the Free $25 allowance with Pinax RPC. No live stream is authorized.

## What remains unverified

- actual processing multipliers
- throughput and output bandwidth
- endpoint behavior
- completeness versus verification RPC
- reorg marker fidelity
- whether one shared module is billed once per block or once per module stage

No production readiness is claimed.
