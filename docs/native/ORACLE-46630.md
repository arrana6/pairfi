# Native 46630 Oracle backend

This branch routes PairFi-native APIs to the separate `pairfi_native_46630` database on the existing Oracle VM. The external 4663 V4/V2 discovery service remains unchanged and owns `pairfi_discovery`. The deployed contracts and roles remain unchanged.

## Storage and reconstruction

`scripts/native/schema.mjs` derives 23 native models from the current canonical Prisma schema. Generate SQL with `prisma migrate diff --from-empty --to-schema .local/native/schema.prisma --script`; this is offline SQL generation. `scripts/native/provision.py` refuses an existing database and any schema containing discovery models. It creates a non-login schema owner and a dedicated non-superuser runtime role. Only exact native database/role localhost HBA entries are added, followed by a configuration reload. PostgreSQL is never restarted or publicly bound.

HBA rejects the native role connecting to discovery, verified with an actual connection attempt. The discovery database's existing PUBLIC CONNECT privilege is unchanged; no discovery permissions or tables were modified. Native application code additionally refuses a database named `pairfi_discovery`, regardless of hostname. Oracle mode requires an explicit native URL naming `pairfi_native_46630`.

`reconstruct.ts` checks chain 46630, the committed factory and contiguous checkpoint; it refuses a different deployment instead of clearing data. It replays factory, token, registry, fee, emergency, treasury, curve, token-transfer and V2-pool logs starting at the artifact's start block. Address discovery fetches constructor transfers in the same range. Protocol identities/parameters are materialized before dynamic effects. Dynamic trades/transfers preserve block/log order. Event effects and checkpoint updates commit together through `withNativeTransaction`; failures roll back and resume from the previous checkpoint. An advisory lock and checkpoint comparison reject concurrent advancement.

Reconciliation checks every pair against the registry, derives primary/secondary identity and graduation state, and reads curve reserves and creator fees. Protocol fees, including the secondary-pair activation fee, and pause flags are refreshed from contracts at that checkpoint. The initial acceptance also verifies every recovered holder against ERC-20 balanceOf at the completed checkpoint. Missing off-chain token descriptions, logos, old labels and audit history are not invented. Historical price/P&L values remain indexer estimates, as labeled in the existing UI. No old Neon data, nonces, sessions or derived rows are copied.

The native service refreshes its checkpoint and state every 60 seconds, with a 20-block confirmation delay. This small Preview runtime has one indexer owner inside the API process. It does not reset checkpoints on restart. Reorg rollback beyond that confirmation delay is not implemented. See `reconstruction.json` and `chain-acceptance.json` for exact blocks and sources; absence of existing secondary pairs is not a claim of completed secondary-pair transaction acceptance.

## API and authentication

`withNativeApi` forwards the existing native routes, including `/api/config` and its native protocol/checkpoint state, to the configured HTTPS origin with a dedicated server-only bearer token. Native modules initialize Prisma lazily, and direct native database access is forbidden when this transport is selected. An inherited legacy DATABASE_URL cannot be contacted on this Preview. Discovery routes retain their existing paths. Home/search federation uses the existing read-only discovery API; no discovery tables exist in native storage.

The standalone bundle reuses the actual native route implementations and NextRequest/NextResponse. An AsyncLocalStorage adapter provides isolated request headers/cookies to shared admin code. There is no SQL endpoint, arbitrary Prisma-method endpoint, generic proxy destination, or database credential in Vercel. The service binds to 127.0.0.1:4190. Its separate Cloudflare Quick Tunnel publishes HTTPS; only the nonsensitive `/health` endpoint is unauthenticated. Every data path requires the bearer token and a PairFi Preview host. Browser-origin mismatches are denied. Request sizes, concurrency, rate, database connections and deadlines are bounded.

Inside the VM only, `PAIRFI_NATIVE_DISCOVERY_LOOPBACK=1` selects the fixed existing discovery API origin `http://127.0.0.1:4188/`, using its existing bearer credential. This avoids a public-tunnel round trip for federation. It never selects the discovery database. Vercel continues using the original HTTPS discovery path. A 2.2-second internal discovery deadline leaves time for a native-only response with an explicit discovery warning during an outage.

The imported admin-wallet-recovery change verifies SIWE chain/domain/URI/signature, atomically consumes the nonce and creates a session, and reconstructs missing profile metadata only after wallet proof plus current chain roles. Every authenticated admin API request reads current roles from the artifact's 46630 access manager. Database roles/active flags and social identities grant no authority. Primary and backup recognition in live chain evidence is separate from signing in with those real wallets. The V1 branch has external wallet connectors; no social or embedded identity path was added.

All non-authentication admin writes are explicitly disabled in this recovery API. No launch, buy, sell, fee claim or admin transaction is executed by the service or validation. Read-only creator fee balances come from the creator wallet's native curves. Creator ownership and portfolio membership remain wallet-based.

## Deployment and credentials

Only `codex/native-46630-oracle` receives Preview variables:

- Existing public 46630 configuration and external discovery URL/token.
- `PAIRFI_NATIVE_API_URL`: this native tunnel's HTTPS origin.
- `PAIRFI_NATIVE_API_TOKEN`: sensitive, server-only, branch-scoped token.
- `PAIRFI_NATIVE_ORACLE=1` and a disabled loopback DATABASE_URL placeholder.

PostgreSQL credentials and the admin session secret remain in root-only `/etc/pairfi-native/runtime.json` on Oracle. systemd passes credentials through LoadCredential. The discovery token is read from its existing VM file without modifying it. Neither credentials nor private runtime files belong in Git. A Quick Tunnel hostname changes on tunnel restart: update only this branch's native API URL and redeploy Preview. This is Preview infrastructure, not a production availability guarantee.

`pairfi-native-api.service` is capped at 192 MiB RAM and 32 MiB swap, 35% CPU, two database connections. The separate tunnel is capped at 64 MiB RAM with no swap. Existing discovery API/tunnel/live services are never restarted. If native resource use is unsafe, stop only `pairfi-native-api` and `pairfi-native-tunnel`; the native database and checkpoint remain intact. Disabling/removing only this branch's Vercel variables and deployment rolls back the Preview without modifying Production.

Build with `node scripts/native/build.mjs server` and `node scripts/native/build.mjs reconstruct`. Install only these new service units and bundles. Use `pnpm build:safe` for the frontend. `vercel.json` invokes Next directly and does not run the old hosted migration/seed script.

## Validation

- `pnpm typecheck --incremental false`, `pnpm lint`, migration-free build.
- `validate-admin-auth` and `validate-admin-recovery`: actual signatures from throwaway wallets, controlled role responses, disposable loopback PostgreSQL; replay, atomic session persistence, logout, wrong chain, role revocation, and unauthorized denial.
- `scripts/validate-native-oracle.ts`: disposable DB only; atomic event rollback/replay, native detail identities, wallet creator/portfolio isolation and HTTPS transport selection.
- Existing creator UX and home-market tests.
- `scripts/native/verify-chain.ts`: live read-only quote eligibility and admin roles.
- `evidence/native-recovery/oracle-api-smoke.json`: actual Oracle native API reads, nonce writes, authentication/origin rejection, isolation and timings.

Do not use the disposable test scripts against the native or discovery databases. Hosted UI acceptance and real primary/backup wallet sign-in must be reported independently; tests with generated wallets do not establish real-wallet login acceptance.

## Recovery acceptance status

The Oracle database and native API are deployed and validated. The integration branch is based on pushed V1 commit `131a58f5e30eb2cd438051b31d85b2831c8eae89`, with the uncommitted admin recovery logic integrated without modifying its source worktree. Five native markets, ten trades and eleven holder records were recovered. WETH and USDG are active with verified decimals and healthy configured feeds. All existing markets are primary and on their bonding curves; no secondary/graduated-market transaction acceptance is claimed.

Thirty-two actual Oracle API checks pass. Native market/quote/detail/creator/nonce sample medians are 105/962/81/229/123 ms. All normal reads and nonce requests in the final 32-check smoke run are under 2 seconds. A separate actual signed unauthorized request took 2.114 seconds, exceeding the 2-second target; none of these sampled requests exceeded 5 seconds. These are VM/API measurements, not hosted Preview end-to-end timings. Successful real-admin session latency is unmeasured.

Typecheck, lint (two pre-existing warnings), migration-free build, focused disposable-database auth/reconstruction/creator/portfolio tests, transport isolation tests and live read-only chain checks pass. The original live/discovery API/tunnel processes retained their PIDs with zero restarts. The previously observed Mac history-worker PID was absent at the final read-only check; no history worker was stopped, restarted or reconfigured, and its health is not certified by this task.

Preview deployment is pending explicit credential-transfer approval. Automatic approval review rejected copying the new native bearer token from Oracle into a protected local file for installation as a sensitive Vercel variable scoped to `codex/native-46630-oracle`. That transfer did not execute. No Vercel variables were modified and no new Preview was deployed. The branch remains local until its native API credentials can be configured before deployment.

Consequently hosted native-market/ordering/detail/Buy-Sell/Launch-Step-2/creator/portfolio/admin-login acceptance is **not validated**. Live primary and backup role recognition passes, but neither real wallet has signed into the new hosted Preview. Admin login recovery, launchpad UI readiness and Track 2 transaction readiness must remain **NO** until those checks pass. No real launch, trade, claim, role change, admin state change, Production deployment or merge was performed.
