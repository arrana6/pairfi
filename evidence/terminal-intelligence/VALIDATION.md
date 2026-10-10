# Terminal intelligence validation

Branch: `feat/terminal-intelligence-core`.
Base: `integration/pairfi-v1-final`, `ecdd50b1f506e2c067f4cd364b90000d4e5db84f`.

## Required commands

| Command | Result | Evidence |
| --- | --- | --- |
| `pnpm prisma generate` | PASS — Prisma 7.10.0 client generated | Command output; no schema changes |
| `pnpm typecheck --incremental false` | PASS | `typecheck.log` |
| `pnpm lint` | PASS — zero errors, two existing warnings | `lint.log` |
| `pnpm build:safe` | PASS | `build-safe.log` |
| `pnpm exec next build --webpack` | PASS — final revision, including request-host forwarding | `next-webpack.log` |

All nine relevant fixture suites passed: terminal-intelligence, market-discovery, market-terminal, historical-coverage, chain-observations, agents-strategy-loops, agents-chainwide-v1, ai-dyor and ai-dyor-phase2. Each has a corresponding log in this directory. Tests ran with `pnpm exec node --import tsx scripts/validate-<suite>.ts`; the terminal suite is also available as `pnpm validate:terminal-intelligence`.

The new fixtures cover all five windows, current/previous/four-window baseline arithmetic, exact decimal amounts, unavailable versus known zero, partial coverage, missing buckets, duplicates, future/stale samples, chain and market identity, quote-side orientation, structured Why-Now conditions, adapter behavior and existing provider/signal integration. The actual GET route is exercised with mocked native transport, including the required preview-host header on all four successful native reads (catalog, two charts and trades).

The historical-coverage suite contained an obsolete assertion for the homepage reader. It now checks the existing `listPublicNativeMarkets` path and its 50-row bound. The homepage implementation was not changed.

## Environment and limits

Validation used the bundled Node 24.19.0 runtime and existing repository dependencies. `pnpm_config_verify_deps_before_run=false` prevents automatic dependency installation against the shared dependency directory. No lockfile changes were required. The `node --import tsx` invocation avoids the sandbox's restriction on the tsx CLI IPC socket.

Builds ran with an isolated environment, no remote service credentials, telemetry disabled, `PAIRFI_BUILD_MEMORY_CACHE=1`, and an unreachable loopback `DATABASE_URL` (`127.0.0.1:1`). Google Fonts required a network-enabled retry after the sandbox DNS failure. A later final-build retry used `UV_THREADPOOL_SIZE=1`, `RAYON_NUM_THREADS=1` and `NODE_OPTIONS=--max-old-space-size=1536` to reduce local memory/disk pressure. Only this task's build processes were stopped during that retry.

Build warnings come from the existing wallet dependencies: optional React Native async-storage and Farcaster Solana packages, and a dynamic dependency expression. The two lint warnings are existing unused bindings in `scripts/testnet-trading-proof.ts`. The optional DYOR live/local database smoke was skipped without a configured database; deterministic DYOR fixtures passed. These checks do not claim live Oracle coverage.

PASS for a measurement means the contract and supported computation are implemented and fixture-tested. Discovery candle/trader coverage remains partial without an existing-source completeness certificate. Ambiguous USD volume stays unavailable. Holder growth and wallet flow depend on available historical samples and retain partial availability. Agent thresholds are unchanged; uncertified historical growth cannot manufacture a suggestion.

## Database and operational boundaries

Schema changes: **NO**. Migration files: **none**. Disposable PostgreSQL 16 migration validation: **NOT_REQUIRED**. Existing V1 migrations and data are unchanged. Manual Oracle database work required: **none**.

No Oracle changes, Production deployment, live migrations, blockchain transactions, discovery-indexer rebuild or Native API rebuild were performed. The integration branch remains at the specified base commit. This work only adds a read model and extends existing readers/provider integration.
