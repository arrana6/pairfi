# PAIRFI TERMINAL NEXT — RC2 RELEASE HANDOFF & HOSTED ACCEPTANCE REPORT

Local documentation and static validation only. No hosted acceptance was executed.

## RC2 identity

| Field | Value |
|---|---|
| Current Terminal RC2 candidate | `0031d81e4a71da5c04decda1885176a8ec63c48b` |
| Branch | `integration/pairfi-terminal-next-preview-rc2-assembly` |
| Parent | `f55c4526065ae36ce7bd33dcb6193bffbf5014b7` |
| Security-fix source | `0f350d376a3c42af12b0b2fa964719acd680f71d` |
| Status | CURRENT TERMINAL RC2 CANDIDATE |
| Hosted acceptance target | exactly `0031d81e4a71da5c04decda1885176a8ec63c48b` |
| Preview deployment id | unset. None was invented. |
| Pushed | NO |
| Deployed | NO |

`0031d81` is the runtime candidate. A documentation commit after it is not the hosted acceptance SHA.

Accepted Agents artifact, unchanged:

- source `c465a5157a56c00fad9da20101c1d55b3e012de4`
- SHA-256 `f898126a2bdb19850b8b026c4be638663e4a4fb4c77d2ea5b6b5603c49a12a3f`
- `PAIRFI_AGENTS_PREVIEW_HOST` remains `pairfi-git-integration-pairfi-terminal-next-me-deb8.vercel.app`

The future Terminal Preview host is sent as `x-pairfi-preview-host` and must match `^pairfi-[a-z0-9-]+-me-deb8\.vercel\.app$`.

`d23049f30a70a5626db58e05bd68abbc3c3e3f18` is not an ancestor of `0031d81` and was not merged. Pair Graph stays a separate product decision.

## Superseded identity

`f55c4526065ae36ce7bd33dcb6193bffbf5014b7` is SUPERSEDED — DO NOT DEPLOY.

It is not a hosted acceptance target. It is SUPERSEDED AND NOT A VALID HOSTED ROLLBACK TARGET FOR THE TRADING-LOCK BUG. That commit kept the Native `/api/config` body. With `VERCEL=1` and `PAIRFI_PREVIEW_LOCK_TRADING=false`, Launch, Buy, Sell, graduation, and secondary-pair signing could still submit.

## Reference classification

| Location | Class | Result |
|---|---|---|
| `docs/market-terminal/preview-rc/ENVIRONMENT_MANIFEST.json` | MUST_UPDATE_TO_RC2 | Placeholder final commit replaced with `0031d81`. Previous SHA kept as superseded. |
| `docs/market-terminal/preview-rc/HOSTED_ACCEPTANCE_HANDOFF.md` | MUST_UPDATE_TO_RC2 | Acceptance target is the exact SHA. |
| `docs/market-terminal/preview-rc/RELEASE_BLOCKERS.md` | MUST_UPDATE_TO_RC2 | Candidate and rollback rule named. |
| `docs/market-terminal/preview-rc/RELEASE_ROLLBACK_MANIFEST.md` | MUST_UPDATE_TO_RC2 | Rollback cannot return to `f55c452`. |
| `docs/market-terminal/preview-rc/RUNTIME_PROVENANCE.md` | MUST_UPDATE_TO_RC2 for the identity row. Assembly history kept. | Final RC2 commit is `0031d81`. The earlier assembly narrative remains. |
| `docs/market-terminal/preview-rc/HOSTED_IMMUTABLE_PREVIEW_ACCEPTANCE_PLAN.md` | MUST_UPDATE_TO_RC2 | RC2 plan created on this branch. |
| `../terminal-hosted-acceptance-plan/.../HOSTED_IMMUTABLE_PREVIEW_ACCEPTANCE_PLAN.md` | SUPERSEDED_WARNING_REQUIRED | Banner and deploy lines now say historical / do not deploy. Matrix body kept as the old plan. |
| `../pairfi-cutover-rollback-runbook/.../PAIRFI_MASTER_CUTOVER_ROLLBACK_RUNBOOK.md` | MUST_UPDATE_TO_RC2 | Unexecuted operator sequence now deploys `0031d81` on the assembly branch. |
| `../cutover-evidence-recording-pack/.../PAIRFI_CUTOVER_EVIDENCE_RECORDING_PACK_REPORT.md` | MUST_UPDATE_TO_RC2 for the unnamed SHA. `f55c452` was already refused. | Report now names `0031d81` as the replacement. `identities.py` was not edited. |
| `../cutover-evidence-recording-pack/scripts/cutover-evidence/identities.py` | HISTORICAL_KEEP for `SUPERSEDED_TERMINAL_RC`. Placeholder left in place. | `RC2_SHA` is still `<ACCEPTED_RC2_SHA>` because that pack's tests require the placeholder assignment. It already rejects `f55c452`. |
| `../native-v1-protection-audit/.../PAIRFI_NATIVE_V1_PROTECTED_RESOURCE_AUDIT.md` | HISTORICAL_KEEP | Records the base the audit was written on. It does not instruct a deploy. |
| `../terminal-next-preview-rc2` at `f55c452` | HISTORICAL_KEEP | Old branch tip with pre-existing uncommitted edits. Not reset or overwritten. |
| `scripts/validate-terminal-next-preview-rc.ts` match on `f55c452` | UNRELATED | Asserts provenance still records the superseded SHA. It does not select a deploy target. |

## Updated documents

On `integration/pairfi-terminal-next-preview-rc2-assembly`:

- `docs/market-terminal/preview-rc/ENVIRONMENT_MANIFEST.json`
- `docs/market-terminal/preview-rc/HOSTED_ACCEPTANCE_HANDOFF.md`
- `docs/market-terminal/preview-rc/RELEASE_BLOCKERS.md`
- `docs/market-terminal/preview-rc/RELEASE_ROLLBACK_MANIFEST.md`
- `docs/market-terminal/preview-rc/RUNTIME_PROVENANCE.md`
- `docs/market-terminal/preview-rc/HOSTED_IMMUTABLE_PREVIEW_ACCEPTANCE_PLAN.md`
- this report

Working copies updated and not committed on their own branches, because those files were already untracked:

- `../pairfi-cutover-rollback-runbook/docs/market-terminal/PAIRFI_MASTER_CUTOVER_ROLLBACK_RUNBOOK.md`
- `../terminal-hosted-acceptance-plan/docs/market-terminal/preview-rc/HOSTED_IMMUTABLE_PREVIEW_ACCEPTANCE_PLAN.md`
- `../cutover-evidence-recording-pack/docs/market-terminal/PAIRFI_CUTOVER_EVIDENCE_RECORDING_PACK_REPORT.md`

## Stale references found

Planning and operator documents that still treated `f55c452` as the commit to deploy or accept:

- RC2 manifests used the placeholder “the local commit whose parent is `f55c452`” instead of the accepted SHA.
- The previous hosted acceptance plan named `f55c452` as the accepted runtime commit and as check A’s expected SHA.
- The master cutover runbook named `f55c452` and `integration/pairfi-terminal-next-preview-rc` as the Terminal deployment.
- The cutover evidence report told the operator to fill `RC2_SHA` later and did not name `0031d81`.

## Stale references fixed

Those deploy and acceptance instructions now name `0031d81e4a71da5c04decda1885176a8ec63c48b` on `integration/pairfi-terminal-next-preview-rc2-assembly`, and they mark `f55c452` SUPERSEDED — DO NOT DEPLOY.

Remaining full-SHA mentions are historical, a parent or base pointer, or an explicit refusal. Stale deployable RC references: ZERO.

## Historical references retained

- Provenance still records `f55c452` as the previous RC, the base, and the parent of `0031d81`, with the signing-bug description.
- The previous acceptance plan’s matrix remains in its worktree under a superseded banner.
- The native V1 audit still records `f55c452` as the base it was written on.
- The evidence pack still stores `f55c452` as `SUPERSEDED_TERMINAL_RC` so a later edit cannot accept it.
- `d23049f` remains excluded.

## Final hosted acceptance matrix

The executable plan is `HOSTED_IMMUTABLE_PREVIEW_ACCEPTANCE_PLAN.md`. It was not run.

Future acceptance still requires, before any hosted request:

1. Discovery AWS stable endpoint accepted
2. Discovery API bearer available
3. Agents AWS stable endpoint accepted
4. Agents API bearer available
5. Native API origin and token confirmed
6. Privy JWKS URL confirmed
7. Privy exact Preview origin configured
8. RC2 branch-specific Vercel environment configured on `integration/pairfi-terminal-next-preview-rc2-assembly`
9. An immutable Preview of exactly `0031d81e4a71da5c04decda1885176a8ec63c48b`

| Check | What must pass |
|---|---|
| A | Immutable deployment identity is SHA `0031d81`, branch `integration/pairfi-terminal-next-preview-rc2-assembly`, host matches the Agents preview-host regex, and `/api/config` is chain `46630` with `previewLockTrading: true`. |
| B | Home loads from `/api/terminal/markets` with no database error. |
| C | Market list keeps PairFi on `46630` / `pairfi-native` and Discovery on `4663` / `uniswap-v2` or `uniswap-v4`. |
| D | Discovery V2 pool id is a 20-byte address on chain `4663`. |
| E | Discovery V4 pool id is a bytes32 on chain `4663`. |
| F | Native rows are chain `46630`, venue `pairfi-native`, through the Preview proxy. |
| G | Native, V2, and V4 detail pages match the selected ids. |
| H | Candles and swaps stay on the selected pool. No swap transaction. |
| I | Ask returns `schemaVersion: ask-v1` for the selected market. |
| J | Omitted format and `format=legacy` return the legacy DYOR shape. |
| K | `format=ask-v1` returns the ask-v1 report and is distinct from J. |
| L | Privy session uses remote JWKS. No PEM. |
| M | Missing auth returns `401` and no owner payload. |
| N | Bad auth returns `401`, clears the session, and does not follow a token JWKS URL. |
| O | Upstream failure stays on the remote-API error path and does not open a hosted database. |
| P | No hosted open of `DATABASE_URL`, `AGENTS_DATABASE_URL`, `TRANSFER_DATABASE_URL`, `PAIRFI_NATIVE_DATABASE_URL`, or `DISCOVERY_DATABASE_URL`. |
| Q | Launch lock: config is `previewLockTrading: true`, and `executeWriteSteps` for `launch` returns before simulation even if the button is bypassed. |
| R | Buy lock: same config proof, and writer batches for `buy`, `swapExactTokensForTokens`, and `execute` refuse before allowance, Permit2, and `writeContract`. |
| S | Sell lock: same config proof, and writer batches for `sell`, `swapExactTokensForTokens`, and `execute` refuse the same way. |
| T | Graduation lock: writer for `graduate` refuses before simulation. |
| U | Secondary-pair lock: a batch of `approve` plus `launchSecondaryPair` refuses before the allowance step. |
| V | Cross-venue Ask identities return `422` `UNSUPPORTED_VENUE`. |
| W | Anonymous client JS contains no service token, JWKS URL, or database URL. |
| X | Zero transaction and zero signing prompts for the window. |

Q–U do not pass on disabled buttons alone. The hosted response must be `previewLockTrading: true` even when Native returns `false` or omits the field, and the shared writer must fail closed when the UI is manipulated.

## Exact future env manifest

Required later, not set by this task:

| Name | Rule |
|---|---|
| `NEXT_PUBLIC_PRIVY_APP_ID` | Public app id `cmugugq5d023j0clexku21keu`. Confirm the RC2 branch override. |
| `PRIVY_JWKS_URL` | Server-only `https` URL for that app. No userinfo, fragment, or PEM. Not `NEXT_PUBLIC_`. |
| `PAIRFI_NATIVE_API_URL` | Confirmed Native `https` origin. Not hardcoded. |
| `PAIRFI_NATIVE_API_TOKEN` | Server-only bearer, at least 32 characters. |
| `PAIRFI_DISCOVERY_API_URL` | Accepted stable AWS Discovery `https` origin. |
| `PAIRFI_DISCOVERY_API_TOKEN` | Server-only bearer for that endpoint. |
| `PAIRFI_AGENTS_API_URL` | Accepted AWS Agents `https` origin. Not a V1 URL. |
| `PAIRFI_AGENTS_API_TOKEN` | New AWS Agents bearer. Not a V1 token. |

Hosted Terminal requires neither `DATABASE_URL` nor `AGENTS_DATABASE_URL`. Both must not be opened.

- `lib/db.ts` throws `Hosted Preview cannot open DATABASE_URL` when `VERCEL=1`, before `nativeDatabaseUrl()` reads `PAIRFI_NATIVE_DATABASE_URL` or `DATABASE_URL`.
- `lib/agents/db.ts` throws `Hosted Preview cannot open AGENTS_DATABASE_URL` when `VERCEL=1` and does not read `DATABASE_URL`.
- `lib/agents/definitions/store.ts` throws `Hosted Preview agents storage is remote-only.` when `VERCEL=1`.

Explicitly absent on the RC2 Preview scope:

| Name | Reason |
|---|---|
| `TRANSFER_DATABASE_URL` | `lib/intel/transfers/db.ts` opens it when set and has no `VERCEL=1` refusal. Ask and DYOR routes use the Agents API and do not import it. Catalog code still in the server bundle will open an inherited value. |
| `PAIRFI_NATIVE_DATABASE_URL` | Preferred by `nativeDatabaseUrl()`. The hosted Prisma guard throws before that read. Absence keeps Oracle native storage off the Preview. |
| `DISCOVERY_DATABASE_URL` | Hosted Discovery reads use `PAIRFI_DISCOVERY_API_URL`. This name is not a hosted client. |

`NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK` is injected as `true` by `next.config.ts` when `VERCEL=1`. Do not set it false.

RC2 env manifest: PASS for the local name, status, and refusal contract. Values were not read or set.

## Rollback rule

No previously accepted safe hosted commit with the RC2 lock is recorded. `0031d81` is the first accepted local candidate with the config stamp and the shared-writer refusal. It has no deployment id.

Terminal rollback must be to another RC2-or-later safe deployment: an immutable Preview of `0031d81e4a71da5c04decda1885176a8ec63c48b`, or a later commit that preserves that stamp and refusal. If the only existing alias predates the lock, leave the failed deployment unaliased.

Old unsafe RC allowed as rollback: NO.

## Deployment blockers

READY TO DEPLOY PREVIEW NOW: NO.

1. AWS Discovery stable endpoint and bearer are not accepted.
2. AWS Agents ask-v1 endpoint and bearer are not accepted. Do not reuse V1.
3. `PRIVY_JWKS_URL` is not confirmed in this task.
4. The Privy allowlist does not yet have the final Preview origin. The historical alias is not assumed assigned.
5. `PAIRFI_NATIVE_API_URL` and `PAIRFI_NATIVE_API_TOKEN` must be confirmed on the RC2 branch. Rows on `integration/pairfi-terminal-next` do not follow this branch.
6. `NEXT_PUBLIC_PRIVY_APP_ID` must be confirmed on the RC2 branch.
7. No immutable Preview of `0031d81` exists.
8. `TRANSFER_DATABASE_URL`, `PAIRFI_NATIVE_DATABASE_URL`, and `DISCOVERY_DATABASE_URL` must be absent on that Preview scope before acceptance.
9. The cutover evidence pack still has `RC2_SHA = <ACCEPTED_RC2_SHA>`. Its validator will not accept a bundle until that constant is replaced with `0031d81`. This handoff did not change that file.
10. No safe prior hosted deployment id exists, so a failed Preview cannot be rolled back to `f55c452`.

## Auto-deploy

From `vercel.json` on `0031d81`, unchanged by this handoff:

| Branch | `git.deploymentEnabled` |
|---|---|
| `integration/pairfi-terminal-next-preview-rc2-assembly` | `false` |
| `integration/pairfi-terminal-next` | `false` |
| `integration/pairfi-terminal-next-preview-rc` | `false` |
| `integration/pairfi-v1-final` | `true` |
| `main` | unset |
| Production | unset |

`integration/pairfi-v1-final` behavior is unchanged. `main` and Production were not enabled. Build command remains `pnpm exec next build --webpack`.

Auto-deploy for the RC2 branch: DISABLED.

## Local static validation

Commands, with database and service URLs removed from the process environment:

- `pnpm validate:terminal-next-preview-rc`
- `pnpm validate:hosted-trading-lock`

Results:

- current candidate `0031d81e4a71da5c04decda1885176a8ec63c48b` is the parent of this documentation and is the runtime SHA
- env manifest names and statuses passed
- auto-deploy disable passed
- hosted database refusal passed
- remote Privy JWKS without PEM passed
- browser import graph passed, 108 client entries
- hosted lock overwrites a proxied false or missing `previewLockTrading` only while hosted
- five signing paths refuse before RPC when the Native lock is false
- zero-transaction handoff text passed

No hosted HTTP request, remote database open, RPC call, or blockchain transaction was made.
