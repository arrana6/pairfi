# Terminal Next AWS runtime preparation

The ask-v1 candidate adds the target-specific contract and dual DYOR formats described in [ASK-V1-RELEASE.md](ASK-V1-RELEASE.md). Its source branch and exact commit are recorded in `provenance.json`; the historical deployment details below are not a fresh attestation. Discovery must use the separately accepted AWS endpoint for the later coordinated release. No endpoint/configuration is changed by building this package.

This package prepares a later manual installation. Phase one does not contact AWS, Oracle, Vercel, or any live data source and does not start services. The release report distinguishes in-process validation from unperformed Linux/database acceptance.

## Provenance and source boundaries

The API and worker are rebuilt from one clean `integration/pairfi-terminal-next` commit, exported using `git archive`. `provenance.json` records its exact hash, source archive hash, lockfile, schema and tool versions. `source-inputs.sha256` records application inputs to esbuild. `SHA256SUMS` covers the complete deliverable inventory. The archive used for building and the validation logs stay outside the transferable package. Existing tracked generated Prisma source is part of the repository; it is regenerated and compared with the commit before bundling. Local caches, ignored files, secrets, logs, Cursor workspace settings and local evidence are not runtime artifacts.

The old API/worker artifacts were pinned to `38f6d178819e0b58a6dfcc01d722d1333d2b28de`. Their `/opt/pairfi-live` Node path, `http://127.0.0.1:4190` Native URL, Oracle memory limits and PEM-era isolation check are not reused. No old bundled code is copied.

## Configuration

`/etc/pairfi-terminal-next` remains root-owned, mode 0700. `runtime.json` and `api-bearer` are root-owned, mode 0600. systemd `LoadCredential` exposes private per-unit copies to DynamicUser. No environment file or secret is in the release. Unknown runtime keys are rejected, and inherited application, database, signer and provider settings are removed before import.

| Key | Required value |
| --- | --- |
| AGENTS_DATABASE_URL | PostgreSQL, explicit `127.0.0.1:5432`, role `pairfi_terminal_agents`, DB `pairfi_terminal_agents_preview`, existing password; only optional `schema=public` query |
| TRANSFER_DATABASE_URL | Identical to AGENTS_DATABASE_URL |
| PAIRFI_NATIVE_API_URL | Independently confirmed authenticated Oracle Native HTTPS origin; no user info, query, fragment or non-443 port |
| PAIRFI_NATIVE_API_TOKEN | Existing server-only Native read bearer, at least 32 characters |
| PAIRFI_DISCOVERY_API_URL | Independently confirmed authenticated Oracle Discovery HTTPS base; no user info/query/fragment/non-443 port |
| PAIRFI_DISCOVERY_API_TOKEN | Existing server-only Discovery bearer, at least 32 characters |
| PAIRFI_AGENTS_PREVIEW_HOST | `pairfi-git-integration-pairfi-terminal-next-me-deb8.vercel.app` |
| AGENTS_POLL_MS | `30000` |
| NEXT_PUBLIC_CHAIN_ID | `46630` (Native PairFi contracts; Discovery/transfer observations retain canonical chain 4663) |
| NEXT_PUBLIC_RPC_URL | Approved HTTPS origin for existing read-only chain-46630 Pair Builder preflight; no signer or transaction submission |

The separate `api-bearer` file must contain a new 32-byte random value encoded as 64 lowercase hex characters, generated on AWS. It must never be reused from either Oracle deployment. The setup helper generates it without printing it, rejects existing runtime/token files and leaves the existing DB password untouched. Runtime validation cannot prove a credential's historical uniqueness; generation on the target establishes that provenance.

Host and port are fixed by the adapter at `127.0.0.1:4194`. Chain contract addresses come from the same RC's `contracts/deployments/46630.json` and are loaded before bundle import. There is no direct Oracle DB path, V1 DB fallback, localhost Native/Discovery source, Cloudflare executable dependency or Oracle username assumption in these adapters. URLs and tokens are not Next.js public build variables. Source host ownership/current tunnel validity must be confirmed separately; syntax validation cannot establish that.

## Authentication and source reads

Privy JWT verification remains in Next.js using `NEXT_PUBLIC_PRIVY_APP_ID` and server-side `PRIVY_JWKS_URL`. AWS Agents uses its service bearer and authenticated ownership forwarded by that web tier. The AWS config rejects PEM keys, Privy/JWKS settings and arbitrary ownership configuration. No Vercel settings are changed. The RC explicitly disables automatic deployment for the integration branch in local `vercel.json`.

Native market transport uses a 3.5-second timeout, no immediate retries, and redirect rejection. Discovery uses a 4.8-second timeout, no immediate retries, same-origin enforcement, and redirect rejection. A source outage remains unavailable; the configured HTTPS source does not fall back to local Oracle storage. The scheduler retries on its next 30-second poll and advances failed runs according to the existing canonical runtime. Pair Builder retains read-only RPC calls and simulation with a 1.8-second timeout and zero transport retries. There is no signing key, autonomous trading, or transaction submission in the AWS adapter.

The worker wrapper preserves the shared AsyncLocalStorage Preview context. It calls the existing scheduler, overlap guard, stale-run recovery and notification/outbox implementation. It opens no HTTP listener. No new product behavior is introduced.

## Capacity and gates

| Setting | API | Worker |
| --- | --- | --- |
| MemoryHigh | 256M | 224M |
| MemoryMax | 320M | 288M |
| Node old-space heap | 192 MiB | 160 MiB |
| CPUQuota | 60% | 40% |
| RestartSec | 60s | 60s |
| StartLimit | 3 per 900s | 3 per 900s |
| MemorySwapMax | 0 | 0 |
| TasksMax / file descriptors | 64 / 1024 | 64 / 1024 |

systemd CPUQuota is a percentage of one CPU: the combined quota is one CPU, approximately half this 2-vCPU machine. Combined hard memory ceilings are 608 MiB, leaving most of the reported 3.7 GiB for PostgreSQL, OS and other overhead. Heap caps leave room for native/WASM/Buffer memory. These are conservative starting proposals, not measured Linux load-test results. Mac build peak RSS does not size the production service. Tune only after measuring RSS, peaks, restart counts, memory pressure and actual run latency.

Both units require at least 768 MiB MemAvailable and PSI `some avg60 <1%`, `full avg60 <0.5%`, valid config and read-only DB acceptance before startup. API binds only loopback; systemd denies other explicit bind ports. Worker has `SocketBindDeny=any`, requires API health, stops with the API and needs an explicit approval marker. It must not be enabled at boot until acceptance. Polling is bounded; it does not use a busy loop.

## Known acceptance limits

- Endpoints and their current authentication acceptance cannot be verified in phase one. Historical temporary tunnel URLs are not deployment defaults.
- `/health` identifies configured storage; it does not prove a DB connection. `db-check.mjs` separately performs read-only identity, exact 17 migration checksum, 49 table and unique/valid/partial overlap-index checks.
- The 13 empty application tables checked on first install are the 10 `Agent*` tables plus `AssetObservation`, `PoolObservation`, and `WalletObservation`; the exact inventory is in `database-expectations.json`.
- Empty local transfer tables mean unavailable wallet coverage, not fabricated balances. The canonical worker consumes transfer observations; it does not launch a transfer indexer. Continuous ingestion is a separate operational decision and no indexer is added here.
- Notification creation and durable outbox are preserved. No email provider is wired by this package; pending outbox rows do not consume delivery attempts. Email delivery is not ready merely because the worker starts.
- The no-service-start requirement prevents disposable PostgreSQL tests, real loopback-listener smoke tests, and Linux systemd/cgroup validation in this phase. Existing fixture tests cover behavior but do not substitute for DB concurrency and target startup acceptance.
- The AWS public IP and the live origin branch are not refreshed during offline preparation. Local remote-tracking provenance is explicitly distinguished from a live GitHub ref.

## Local reproduction

Use a new clean `git archive` export with existing dependencies matching `pnpm-lock.yaml`. Do not copy `.env` files. Use the validation preload `scripts/agents/aws/no-network.cjs`; it blocks TCP, DNS, listeners and unmocked fetch. Run Prisma generation, typecheck, lint, `pnpm build:safe`, `pnpm exec next build --webpack`, the relevant fixture validators and AWS validators. Use local font response fixtures for the web builds so Google is not contacted. Record that substitution; this package deploys Agents, not the web build.

Build with `node scripts/agents/aws/build.mjs ABSOLUTE_NEW_OUTPUT EXACT_RC_SHA SOURCE_ARCHIVE_SHA256`. Copy the final report only after validation, then regenerate `SHA256SUMS` and verify the archive independently. Never run the target acceptance scripts as local tests: they intentionally connect to services in the later installation phase.
