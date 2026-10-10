# PairFi Terminal Next backend integration

Target: `integration/pairfi-terminal-next`.
Base: `ecdd50b1f506e2c067f4cd364b90000d4e5db84f`.

Integration order:

1. `c71957f71471535866de1fd1afe4ff46d2a5e5e6` (Intelligence), merged and tested before Runtime.
2. `17018b5bcc4b82a45ebd706de84ea21c8dce6499` (Agents Runtime).

## Resolution

The only textual conflict was `lib/agents/strategy/chain-provider.ts`. The combined provider retains Intelligence's candidate catalog, per-token detail cache, per-market history cache, bounded concurrency, base/quote directional counts, certified volume growth and provenance. It also retains Runtime's complete-versus-partial wallet coverage, convergence signals, wallet-flow evidence and deduplicated coverage counts across token catalogs.

An automatic-merge gap in `loadObservationDetails` was corrected to carry the token's transfer coverage and clear inherited coverage when that source is unavailable. The integration fixtures exercise the actual default provider, so catalog caching cannot hide missing token enrichment.

No duplicate AgentDefinition, AgentRun, AgentSignal, AgentSuggestion, Strategy Engine, ObservationProvider, DYOR or Pair Builder was introduced. The 4663 discovery and 46630 native service implementations, chain configuration, contracts and indexers are unchanged from the base.

## Validation

| Check | Result |
| --- | --- |
| `pnpm prisma generate` | PASS |
| `pnpm prisma validate` | PASS |
| `pnpm typecheck --incremental false` | PASS, including the added regression tests |
| `pnpm lint` | PASS, zero errors and two existing warnings |
| Integration-specific ESLint check | PASS, no warnings |
| `pnpm build:safe` | PASS with 3072 MB heap |
| `pnpm exec next build --webpack` | PASS with 3072 MB heap |
| All 16 fixture suites listed below | PASS |

Lint warnings are existing unused bindings in `scripts/testnet-trading-proof.ts`. Build warnings originate in existing wallet dependencies (optional React Native async-storage/Farcaster Solana packages and a dynamic dependency expression). The full build recovered from transient network retries and completed compilation, TypeScript and page generation. The generated Prisma files retain the Runtime branch's generator-produced whitespace rather than introducing regeneration drift.

The Intelligence-only checkpoint passed terminal-intelligence, historical-coverage, chain-observations, market-discovery and agents-strategy-loops before the Runtime merge.

The combined fixture suite includes terminal-intelligence, historical-coverage, chain-observations, market-discovery, market-terminal, agents-strategy-loops, agent-definitions, agents-server, live-agents-v1, future-trading-agents, agents-chainwide-v1, ai-dyor, ai-dyor-phase2, agents-runtime, terminal-backend-integration and wallet-auth (13 tests).

The added regression tests verify simultaneous certified historical intelligence and wallet convergence, null versus zero under partial wallet coverage, quote direction, transfer coverage propagation, detail/history read deduplication, notification ownership and qualification, duplicate notification/outbox suppression, competing email claims, stable retry identity, preference revocation, attempt limits, and result fencing after a terminated or superseded run. Email providers and database delegates are fixtures; no real email is sent.

Validation runs use an isolated environment, existing dependencies, Node 22.23.2 and pnpm 10.33.3. `pnpm_config_verify_deps_before_run=false` prevents dependency installation into the shared dependency directory. Builds disable telemetry, use an in-memory webpack cache, and set DATABASE_URL to the unreachable `127.0.0.1:1` validation endpoint. The first safe-build attempt compiled successfully but exhausted a 1536 MB heap during TypeScript checking; validation was retried with a 3072 MB heap. Network access is used for build-time fonts. No service credentials or deployment environment are provided.

## Database and operational scope

Prisma generation and schema validation do not connect to a database. The integrated schema and generated client match the Runtime commit. All pre-existing migration files are unchanged. These three migrations are preserved byte for byte, ordered after their prerequisite tables:

- `20261010120000_agents_runtime_wallet_safety`
- `20261010121000_transfer_cursor_safety`
- `20261010123000_agent_run_overlap_guard`

The partial unique index `AgentRun_one_running_per_agent` remains migration-defined; it is not duplicated as an unconditional Prisma uniqueness constraint.

No migration was applied anywhere. `validate-agents-runtime-db` and `validate-discovery-storage` were not run: the former needs a prepared disposable PostgreSQL database and performs destructive fixture setup; the latter applies migrations. This integration validates runtime behavior with fixtures and schema/migration consistency statically, not live PostgreSQL concurrency or migration execution. DYOR's optional local database smoke was skipped because no database was configured.

Oracle was not changed. No service was started or restarted, no Production deployment was performed, and no blockchain transaction was executed. Existing feature and V1 worktrees were not edited. Readiness here means the combined backend is available for Terminal product-shell development; runtime activation and database rollout remain separate work.
