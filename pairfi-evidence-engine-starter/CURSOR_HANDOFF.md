# Cursor handoff — integrate PairFi Evidence Engine v0.1

This package is **already implemented and unit tested**, but it is NOT merged into PairFi. The existing Terminal work is a separate effort. Keep its active files and changes isolated.

## Prompt to give Cursor

> Integrate the attached `pairfi-evidence-engine-starter` source into PairFi as a **read-only market intelligence foundation**. This package already contains TypeScript types, indexer freshness gates, validation, a deterministic evidence-backed activity investigator, a read-only source adapter, and tests. First inspect the current repository and avoid interfering with the ongoing Terminal redesign. Adapt the code to existing project conventions; do not overwrite working files or blindly paste the sample Prisma fragment. Implement a genuine read-only adapter using the **actual** Discovery/indexer models and verified chain-head data. Confirm source history completeness and the correct V2/V4 quote-side volume decoder before reporting any finding. Wire an authenticated and rate-limited investigation API to the existing agent persistence, and add an accessible Analyze action beside the market chart when the Terminal branch is ready. Store reports and evidence with user isolation. Do **not** sign, send, trade, enable wallet delegation or modify smart contracts. Do not claim production functionality until you have exercised the real API and database. Run all tests and check whether stale data, missing candles, missing safe head, unknown quote prices, or RPC failures block unsupported conclusions. Return modified paths, test logs, verification limits, and remaining integration blockers.

## Strict launch conditions

- Source adapter maps real schema fields; no fictional records in production.
- Chain head is independently observed and time-stamped; `UNKNOWN` cannot be treated as `HEALTHY`.
- Coverage is proven from indexer checkpoints/gaps and retention, not inferred from nonempty rows.
- Quote volume is not USD volume. Never claim wallet ownership from a V4 sender address alone.
- Current investigate flow is only a deterministic evidence foundation, not an LLM-powered chart/risk/whale analyst.
- Do not merge or migrate without reviewing Prisma overlaps and write permissions.

## Standalone verification

`npm install && npm test` (Node 20+). The package compiles under TypeScript strict mode and had 14/14 tests passing in its build environment.
