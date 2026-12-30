# Agents runtime and wallet intelligence

Feature branch: `feat/terminal-agents-runtime`, based on `ecdd50b`.

This change preserves AgentDefinition, AgentRun, AgentSignal, AgentSuggestion,
StrategyScheduler and ObservationProvider. All work is off-chain. No blockchain
transactions, contracts, hosted databases, Oracle processes or production settings
were changed during implementation.

## Runtime

Run `pnpm agents:worker` in a supervised, long-lived Node 22 process. `pnpm
agents:build` also builds `.local/agents/worker.mjs`, which can be started with
`node .local/agents/worker.mjs`. The API remains a separate process. Do not run the
worker in a serverless request or build hook.

Required environment:

- `AGENTS_DATABASE_URL`: existing dedicated Agents application storage.
- `TRANSFER_DATABASE_URL`: explicitly configured transfer storage, including the
  existing TokenTransfer, TokenTransferCursor, WalletTokenBalance, WalletObservation
  and HolderSnapshot tables. This is required to read wallet evidence when native
  markets are loaded through `PAIRFI_NATIVE_API_URL`. Local legacy indexers can
  continue using their existing native storage configuration when unset.
- Existing discovery/native read-provider configuration. Unavailable sources stay
  unavailable; no wallet, price, volume or profit data is invented.
- `AGENTS_POLL_MS=30000` (optional, minimum 1000). Polling does not change the minimum
  agent schedule of 5 minutes. Supported schedules: 5m, 15m, 1h, 6h, 24h.
- Remote database access requires the corresponding explicit
  `AGENTS_DATABASE_ALLOW_REMOTE=1` / `TRANSFER_DATABASE_ALLOW_REMOTE=1` opt-in.

Polling starts immediately, serializes ticks within the process, catches poll
failures, and stops scheduling after SIGTERM/SIGINT. A database transaction locks
an agent before claiming a run; scheduled slots have unique idempotency keys and
a partial unique index enforces at most one RUNNING row per agent. Multiple worker
processes and manual runs share those protections. Run Now is limited to one
accepted request per user per 60 seconds, across that user's agents. Active agents
are limited to 5, with owner-row locking for concurrent create/resume/edit.

Observation loading has a five-minute timeout. A failed attempt is persisted as
FAILED and its next schedule advances from completion time. There is no immediate
retry loop. The next scheduled slot is the retry. Legacy QUEUED rows can still be
claimed once. Runs interrupted for 30 minutes are failed and rescheduled on the
next tick; a late worker cannot save signals, suggestions, proposals or completion
after recovery. Pause clears nextRunAt and cancels queued work. An already-running
observation may finish, but cannot restore a paused schedule. Resume schedules one
full interval ahead. Runs missed during downtime are coalesced into one due run.

## Identity and legacy compatibility

The public Terminal, Pair Scout and DYOR remain public. Create, My Agents, agent
UUID routes, edit, Run Now, pause/resume, runs and notifications require a server
verified Privy session. The browser exchanges its Privy access token at
`POST /api/auth/session`; the host-only HttpOnly, Secure-in-production, SameSite
Strict cookie expires with the token. It refreshes while signed in and is deleted
on sign-out. The server verifies ES256 signature, issuer, app audience, subject,
issued-at, session ID and expiration for every request. The exchange requires a
same-origin request. UUID and wallet fields never establish ownership.

Configure the Terminal Next web server with `NEXT_PUBLIC_PRIVY_APP_ID` and
server-only `PRIVY_JWKS_URL`, copied from the same trusted Privy development app.
The app ID must match the frontend's build-time value and the token audience.
The URL must use HTTPS, with no embedded credentials or fragment. Keep it out of
`NEXT_PUBLIC_*`, browser responses and client configuration. No app secret is
required. Terminal Next no longer reads `PRIVY_VERIFICATION_KEY` or accepts a PEM
fallback; V1's existing Privy flow is unchanged.

`jose.createRemoteJWKSet` fetches only the configured URL; JWT `jku`, `x5u`, embedded
keys, issuer and audience never choose a key source. `kid` only selects among the
trusted JWKS keys, and the signature must still verify. Verification pins ES256,
issuer `privy.io`, the configured audience and required expiration, retaining the
existing subject/session checks. See [Privy's token contract](https://docs.privy.io/authentication/user-authentication/access-tokens)
and [jose's remote JWKS resolver](https://github.com/panva/jose/blob/main/docs/jwks/remote/functions/createRemoteJWKSet.md).

The resolver is reused across requests with a 5-second fetch timeout, a 10-minute
cache lifetime and a 30-second cooldown after a successful fetch. An unknown key
fails closed during that cooldown; a later request refreshes the JWKS and can
accept a rotated signing key without a restart. Redirects are not followed.
Network, HTTP, JSON, key-selection and signature failures return no session.
Previously fetched keys can verify signatures while the cache is fresh; a failed
refresh never permits stale-cache fallback after expiry.

Verification runs in the web tier. The Oracle Agents API still checks its separate
service bearer and trusts the forwarded verified owner. Adding these settings only
to Oracle's `/etc/pairfi-terminal-next/runtime.json` does not configure the web
deployment. Existing Oracle installation bundles and fixed-PEM staging instructions
describe the older deployed version; this source change does not update them.
No Oracle/Vercel configuration, services or V1 files were changed. The standalone
auth tests use generated keys and mocked HTTP responses, with no live credentials.

The verified subject maps to `usr_<sha256(Privy DID)>`. The existing authenticated
server-to-server proxy forwards that identity using its private service bearer.
Never expose the service bearer to a browser. Direct service calls with the old
`own_<uuid>` identity now receive 401. Legacy definitions and history remain stored
but are not visible to new users or scheduled. There is deliberately no automatic
cookie-based ownership adoption. Any later migration requires an operator to
independently prove ownership and update ownerId; possession of the old UUID is
not proof. Wallet connection alone does not sign a user into Agents.

## Wallet semantics

Transfer facts, derived balances, observations, snapshots and cursor updates are
committed together under a per-token PostgreSQL advisory lock. Duplicate
chain/transaction/log entries do not double-count balances. Concurrent checkpoints
cannot skip gaps or move backwards. Empty ranges still record block timestamps.
The scanner checks confirmed heights, checkpoint hashes, log/range validity and
hash stability during a batch. A same-height reorg, falling head or legacy cursor
without a hash invalidates derived rows and replays from the configured origin.
This is conservative and can require a large replay; no unverified prefix is kept.
A non-genesis reorg also clears complete-history proof until the deployment boundary
is independently re-established.

`completeness=complete` on a cursor means caught up over the configured range.
`historyComplete` is separate, and defaults to false for existing cursors and
first-seen discovery starts. Only genesis or an independently verified deployment
boundary permits complete-history claims. A first inbound transfer alone is not
proof of a new position. Balance values are transfer-derived and assume standard
ERC-20 Transfer accounting; rebases or tokens that omit events need another data
source. Holder censuses are withheld without complete, consistent history.

The observation layer records inflow/outflow/net raw amounts, window bounds and
provenance. It supports 1h, 6h and 24h derivation, accumulation/distribution,
increasing/decreasing positions when starting balances are known, new positions,
large transfers with a disclosed threshold, and wallet convergence. Convergence
means distinct addresses entering the same asset; common ownership and wallet
skill are unknown. Self-transfers and duplicate logs do not inflate flow. No smart
money or P&L claims are made. Truncated histories and stale/partial windows remain
explicit in coverage; absent data is not represented as a measured zero.

The transfer indexer remains a separately invoked read-only indexer:
`node --import tsx indexer/transfers/index.ts`. Configure its token list, chain,
confirmed depth and starting blocks before scheduling it through your process
supervisor. Starting the Agents worker does not secretly initiate an unbounded
chain backfill.

## Notifications

A qualifying suggestion is SUGGESTED, score >= 70, confidence >= 40 and action
OPPORTUNITY, PROPOSE_PAIR or AVOID. The suggestion and in-app notification are
persisted in the same transaction. A completed run alone never notifies. Retry IDs
are deterministic for a run/subject, notification uniqueness is per suggestion,
and retries preserve expiry and human review state. Public Scout refresh/expiry
queries are isolated from personal suggestions.

`GET /api/agents/notifications` returns the latest 50 owned notifications.
`PATCH /api/agents/notifications/:id` with `{ "read": true|false }` changes only an
owned notification. Each record contains owner, agent, suggestion, subject,
market, score, summary, deep link, readAt and createdAt. Personal suggestion and
proposal UUID lookups also enforce ownership.

Email is PREPARED, not externally configured. A trusted identity adapter may call
`setVerifiedAgentEmail` only after obtaining the user's verified email and consent.
There is no arbitrary client-email setter. Implement `AgentEmailProvider.send`
and pass it to `startAgentWorker({ emailProvider })`. The persisted payload has
agentName, market, score, whyNow and a relative Review in PairFi path. The provider
must build the absolute link from a configured trusted PairFi origin, escape email
HTML, apply a bounded request timeout, and honor the persistent idempotency key.
That key is required for safety if a send succeeds but its acknowledgement is lost.

Without a provider, pending rows are retained without consuming attempts. With a
provider, workers claim a 60-second lease and use a claim token to fence stale
acknowledgements; failures back off exponentially and stop after five attempts.
Disabled or changed email preferences cancel delivery. No live email was sent.

## Future manual database steps — not executed on V1 or Oracle

Use a maintenance window, stop the Agents worker/API and transfer writer, and take
backups of the intended Agents and transfer databases. Verify their host and
`current_database()` before proceeding. Do not use the project's current V1
DATABASE_URL. Do not run `pnpm build` (which has a hosted migration hook), `db push`,
`migrate reset`, or the full migration chain against a partial service database.

New migrations:

1. `20261010120000_agents_runtime_wallet_safety` — application tables only.
2. `20261010121000_transfer_cursor_safety` — transfer cursor columns only.
3. `20261010123000_agent_run_overlap_guard` — application run invariant.

For existing separately provisioned service databases with the base schema:

```sh
# Set these to the separately reviewed targets, not the existing V1 DB.
export FUTURE_AGENTS_DB_URL='postgresql://.../agents_database'
export FUTURE_TRANSFER_DB_URL='postgresql://.../transfer_database'
psql "$FUTURE_AGENTS_DB_URL" -X -v ON_ERROR_STOP=1 -c 'SELECT current_database();'
psql "$FUTURE_TRANSFER_DB_URL" -X -v ON_ERROR_STOP=1 -c 'SELECT current_database();'
psql "$FUTURE_AGENTS_DB_URL" -X -v ON_ERROR_STOP=1 -c 'SELECT "agentId", count(*) FROM "AgentRun" WHERE status = '\''RUNNING'\'' GROUP BY "agentId" HAVING count(*) > 1;'
```

If the overlap query returns rows, stop and reconcile those interrupted runs;
do not arbitrarily delete history. After verifying an empty overlap result:

```sh
psql "$FUTURE_AGENTS_DB_URL" -X -1 -v ON_ERROR_STOP=1 -f prisma/migrations/20261010120000_agents_runtime_wallet_safety/migration.sql
psql "$FUTURE_AGENTS_DB_URL" -X -1 -v ON_ERROR_STOP=1 -f prisma/migrations/20261010123000_agent_run_overlap_guard/migration.sql
psql "$FUTURE_TRANSFER_DB_URL" -X -1 -v ON_ERROR_STOP=1 -f prisma/migrations/20261010121000_transfer_cursor_safety/migration.sql
DATABASE_URL="$FUTURE_AGENTS_DB_URL" pnpm prisma generate
```

Those SQL files are intentionally not silently re-runnable: record their successful
application in the operator's service migration ledger. If the target already uses
Prisma's full-schema migration history, use `prisma migrate deploy` against that
reviewed full-schema target instead of manually applying SQL. Do not mark an
unrelated service migration applied merely to bypass a missing table.

After migration, configure the trusted Privy JWKS URL/app ID, explicit transfer source
and existing observation sources. Start one supervised Agents worker, verify its
health by inspecting AgentRun/nextRunAt on a test account, and then enable it for
users. Existing hashless transfer cursors will require a replay on their next scan.
Optional email delivery additionally needs a verified-email identity adapter,
consent UI, configured provider and a trusted PairFi base URL.

## Local validation

The test suite refuses any database except
`127.0.0.1:55439/pairfi_agents_runtime_test`, with matching DATABASE_URL and
AGENTS_DATABASE_URL. It creates synthetic data and uses mocked chain reads and
email sends. No blockchain transactions or external notifications are sent.

All 17 migrations were applied successfully to disposable PostgreSQL. Comparing
that database with the Prisma schema produces only the same three differences as
the base branch: two AgentRun SQL defaults and one WalletObservation index name.
This change introduces no additional schema drift; those inherited differences
are not silently changed by the new migrations.

```sh
pnpm prisma generate
pnpm typecheck --incremental false
pnpm lint
pnpm build:safe
pnpm exec next build --webpack
pnpm validate:privy-session
pnpm validate:agents-runtime
pnpm validate:agents-runtime-db
```

Also run every existing Agents, chain-observation and wallet-auth validation.
The built worker was additionally started against paused synthetic agents in the
disposable database, allowed to poll, and stopped successfully with SIGTERM.

For resource-constrained local verification, the existing build configuration
supports `PAIRFI_BUILD_MEMORY_CACHE=1` to avoid a large webpack filesystem cache.
The web builds here use that setting with
`NODE_OPTIONS=--max-old-space-size=3072`; neither setting changes production
configuration or runs a database migration.
