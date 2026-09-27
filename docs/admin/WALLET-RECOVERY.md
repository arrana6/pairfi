> Integration note: this recovery has been incorporated into the separate native Oracle Preview branch. See [native runtime and rollout](../native/ORACLE-46630.md) and `evidence/native-recovery` for the current database transport, validation and deployment status. The original investigation below describes the source fix.

# PairFi admin wallet recovery

## Reproduction and source of truth

On 2026-09-25, the open Preview at `https://pairfi-oux1v97a7-me-deb8.vercel.app/admin` showed connected wallet `0xa97f…8BA5`, Robinhood Chain Testnet (46630), and “Admin authentication failed.” Retrying sign-in did not produce a signature prompt. Browser diagnostics reached the nonce step. The configured native database remains Neon; a bounded read-only connection returned SQLSTATE `53000` (account/project quota exceeded). Moving external discovery to Oracle did not move native admin nonce/session storage.

A read-only role enumeration at block **124177742** on chain **46630** verified the committed ProtocolAccessManager **0xb89Ea878dF9D7329B83c5a5Dd2556FB8CeA94b2f**:

| Wallet | Current roles |
| --- | --- |
| Primary/connected: `0xa97f3C59867a243E87A1Fd1D0Dbdf55F08d98BA5` | DEFAULT_ADMIN_ROLE, ASSET_MANAGER_ROLE, RISK_MANAGER_ROLE, FEE_MANAGER_ROLE, TREASURY_MANAGER_ROLE, EMERGENCY_ROLE, OPERATIONS_ROLE |
| Backup: `0xC7309307ad2627EC1cb03b399B2c29F2BDdA2fB1` | DEFAULT_ADMIN_ROLE only |

The manifest's historical `superAdmin` deployment field is `0x8043583694b5B1083501A4B10319e5d98e410972`; it is not a current role holder. The recovery uses current `hasRole` reads, never that historical field or a hardcoded wallet allowlist. No roles, contracts, or transactions were changed.

## Previous decision path

Connected wagmi account → configured wallet chain → native `AdminNonce` insert → SIWE signature/domain/URI/chain verification → native `AdminUser` existence and `active` → database roles → native `AdminSession` → portal/API access. `/auth/me` separately read chain roles for navigation/control display, while contract transactions remained protected by AccessControl. `requireAdmin` used database roles for server actions.

Consequences: the Neon quota stops login before signing; a fresh native database without old admin rows would reject valid role holders; database `SUPER_ADMIN` could authorize off-chain API changes for a wallet without the corresponding chain role. Google/Apple/email are not part of this path. Discovery `Discovered*` tables and chain 4663 are unrelated to it.

## Changed decision path

Connected wallet on **46630** → server-issued native nonce → exact SIWE signature/domain/URI/chain verification → fresh `hasRole` reads against the committed **46630** access manager (RPC chain verified) → atomic nonce claim + supplemental profile reconstruction + native session → live role verification on every authenticated API request → current permission required for the action.

- No database role/active flag grants or removes chain authority. The existing columns are left intact for compatibility; profile labels are the only editable user metadata.
- Missing `AdminUser` metadata is reconstructed only after valid wallet proof and a live role check. Existing metadata is preserved. No migration from Neon is required for authorization.
- Failed role reads deny access; no cached/database privilege fallback. Users lists current role holders, including backups without profiles, and displays their actual permissions.
- Client content/actions lock on disconnect, account mismatch, wrong chain, or session verification error. A network-switch screen names Robinhood Chain Testnet (46630).
- Nonce consumption/session creation share a transaction, preventing concurrent replay and preserving the nonce if persistence fails. Opaque random sessions/JWT wrapping, cookie controls, logout revocation, and transaction signing remain in place.
- A roleless embedded wallet is denied even if a stale database row says SUPER_ADMIN. Social identity cannot mint an admin session or grant roles.

## Native database requirements and rollout

`PAIRFI_NATIVE_DATABASE_URL`, when configured, is the authoritative native Prisma path; otherwise the existing `DATABASE_URL` remains in effect. It never falls back to `DISCOVERY_DATABASE_URL`. `NATIVE_RPC_URL` optionally overrides the public native RPC for admin reads; discovery/indexer RPC variables cannot choose the authorization chain.

Persistent nonce/session state is security state, not an authority whitelist. It must remain durable across serverless requests so nonce replay protection and logout revocation work. A database outage therefore returns an explicit 503 and grants no session. In-memory or unsigned fallback sessions are intentionally absent.

For a fresh Oracle native database, provision the existing native Prisma schema separately through the database owner's approved workflow. No new schema migration is part of this fix. Minimum authentication tables are `AdminNonce`, `AdminSession`, and `AdminUser` (for existing foreign keys); `AdminAction` stores supplemental audit history. Existing role holders can reconstruct their own profile rows after signing in. Do not copy old nonces/sessions; users sign in again. Old labels and audit history are optional data migration decisions, not prerequisites for authority. The full fees/liquidity/treasury/risk/oracle/governance/audit portal also needs the native indexer tables and history; a fresh empty database cannot reconstruct all historical portal data from an admin-role read.

Once the native connection and schema are ready, configure the existing Preview to use that native database, build the recovery branch with `pnpm build:safe`, then perform real wallet sign-in and read-only portal acceptance. `pnpm build:safe` directly invokes Next and never invokes `scripts/hosted-migrate.mjs`. For local disk-constrained checks, `PAIRFI_BUILD_MEMORY_CACHE=1 pnpm build:safe` uses an in-memory webpack cache instead of writing a large disk cache. The original `pnpm build` retains its migration behavior; do not use it for this recovery's build check. No shared database, Preview deployment, roles, or merge is applied by these local changes.

## Validation

- `node --import tsx scripts/validate-admin-auth.ts`: SIWE construction, signing, domain/URI/chain restrictions, cookie integrity, wallet mismatch/disconnect and signout guards.
- `PAIRFI_ADMIN_TEST_DATABASE_URL=postgresql://pairfi_admin_test@127.0.0.1:54790/pairfi_admin_recovery_test pnpm validate:admin-recovery`: disposable loopback PostgreSQL only; real throwaway SIWE signatures with controlled role RPC responses. Tests missing metadata, stale/inactive metadata, roleless database SUPER_ADMIN, backup roles, every-request API permission/revocation, wrong chain/RPC outage, nonce race/replay, rollback, logout and storage failure. This is not a claim of signing in with the real primary or backup wallet.
- Live chain evidence: `evidence/admin-recovery/live-roles.json`.
- Production HTTP smoke checks use `evidence/admin-recovery/smoke-local.mjs` against the build on loopback port 4197, with the disposable native DB override and real 46630 RPC. They never use the real admin wallet or send transactions. One RPC 503 was observed before a successful retry.
- Final build/typecheck/lint and portal acceptance status are recorded in `evidence/admin-recovery/REPORT.md`.
