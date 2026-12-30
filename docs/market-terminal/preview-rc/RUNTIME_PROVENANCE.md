# Terminal Next Preview RC2 — runtime provenance

Local branch: `integration/pairfi-terminal-next-preview-rc2-assembly`.
Pushed: NO. Deployed: NO.

The suggested branch `integration/pairfi-terminal-next-preview-rc2` and worktree `../terminal-next-preview-rc2` already existed with uncommitted trading-lock edits. They were not reset, cleaned, or overwritten. This assembly is the unique replacement.

## RC2 identity

| Field | Value |
|---|---|
| Previous RC | `f55c4526065ae36ce7bd33dcb6193bffbf5014b7` |
| Previous RC status | SUPERSEDED — DO NOT DEPLOY |
| Base | `f55c4526065ae36ce7bd33dcb6193bffbf5014b7` |
| Security fix | `0f350d376a3c42af12b0b2fa964719acd680f71d` |
| Final RC2 commit | `0031d81e4a71da5c04decda1885176a8ec63c48b` |
| Final RC2 status | CURRENT TERMINAL RC2 CANDIDATE |

Hosted acceptance must target `0031d81e4a71da5c04decda1885176a8ec63c48b`. Do not deploy `f55c452`. That previous RC is SUPERSEDED — DO NOT DEPLOY and is not a valid hosted rollback target.

`f55c452` kept the Native `/api/config` body, including `previewLockTrading: false`. With `VERCEL=1` and `PAIRFI_PREVIEW_LOCK_TRADING=false`, Launch, Buy, Sell, graduation, and secondary-pair signing could still submit. The security fix is parented on that commit. It preserves the Native body, forces `previewLockTrading: true` under the hosted lock, and refuses those five writes before simulation, allowance, Permit2, or `writeContract`.

`0031d81e4a71da5c04decda1885176a8ec63c48b` starts at the previous RC and adds only that security fix, the RC2 auto-deploy disable entry, the lock validator already contained in the fix, and the manifests as of that commit. A later documentation commit on this branch does not change that runtime candidate and is not the hosted acceptance SHA.

The previous RC itself was assembled on `b06be30f296a92f6531a8d2cc97c5b453eb68c20`.
That commit's parent is the accepted Ask integration candidate `16c8b6590dc72016dd31c1e39f2345c1c93367c5`.

## Why the previous RC included this base

The notes in this section are the previous RC assembly record. They are not a new observation of the current `integration/pairfi-terminal-next` checkout.

During that assembly, `integration/pairfi-terminal-next` was checked out at `e602f70e0808e099157920a19f6f52925d087f3f` and was dirty.
That checkout was behind `origin/integration/pairfi-terminal-next` at `c000cf54f52c14289a2b68ee639f2ef79acce107`.
The older note that origin was `38f6d17` is stale. Origin has since accepted the North Star, phase template, Native API transport, federation isolation, and Discovery home index commits.
Those commits remain in this RC because `c000cf54` is an ancestor of the base.
The dirty terminal-next worktree, including uncommitted chainwide coverage edits, was not copied.

## Runtime commits included

| Commit | Role | Conflict |
|---|---|---|
| `e602f70e0808e099157920a19f6f52925d087f3f` | Previous local Terminal runtime: hosted DB refusal, remote JWKS, blank-chain fallback, auto-deploy disable | Preserved underneath origin. Not the tip. |
| `72835b2` | North Star product contract | Docs only. No conflict. |
| `e08ab80` | Phase completion report template | Docs only. No conflict. |
| `8e6472c` | Native feed uses the Native API transport | Already on origin. Kept. |
| `e92469a` | Federation source isolation | Already on origin. Kept. |
| `78f20e7` | Federation evidence report | Docs/evidence. Kept with its runtime parent. |
| `cbe6042` | Discovery home exact pool counts | Already on origin. Discovery migration 18 stays Discovery-only. |
| `c000cf54f52c14289a2b68ee639f2ef79acce107` | Current origin tip and Ask integration base | Used as the Terminal base. |
| `e5ffb9788eb28c4fade071d26545a6c3fb20534a` | Ask/DYOR hosted transport. Same tree as `0d67084ab5816ff751cd4387dde4686c9f39ce82` | Cherry-pick onto origin. No conflict recorded. |
| `d086e92a8cfe01b43cb11bdfa3525a197400b669` | Exact-market Ask trader UI. Same tree as `1f1b47f21da7c4ebbe80d139d42dffcdc6f9b85a` | Cherry-pick onto the transport commit. No conflict recorded. |
| `16c8b6590dc72016dd31c1e39f2345c1c93367c5` | Ask integration candidate validation harness | Test harness only. No product conflict. |
| `b06be30f296a92f6531a8d2cc97c5b453eb68c20` | Legacy and `format=ask-v1` DYOR consumer compatibility | Applied on the candidate. Terminal routes keep both formats. |

## Intentionally excluded

| Commit | Reason |
|---|---|
| `2581b64598c94c6619b9d806e75117f84a79e09e` | Offline compatibility evidence only. |
| `c465a5157a56c00fad9da20101c1d55b3e012de4` | Agents artifact source. Not packaged or deployed here. |
| `4a261d5a7d4195d69674614ae64d0e295bea3b2a` | Agents packaging report only. |
| Dirty `integration/pairfi-terminal-next` worktree | Uncommitted and unrelated to this RC. Left untouched. |
| `d23049f30a70a5626db58e05bd68abbc3c3e3f18` | Validator-maintenance candidate. Separate from RC2. Not cherry-picked. |
| Dirty `integration/pairfi-terminal-next-preview-rc2` worktree | Pre-existing uncommitted edits. Left untouched. |

## Agents consumer compatibility

Accepted Agents artifact SHA-256: `f898126a2bdb19850b8b026c4be638663e4a4fb4c77d2ea5b6b5603c49a12a3f`.
Artifact source: `c465a5157a56c00fad9da20101c1d55b3e012de4`.
Agents migration contract: 17 accepted entries, 0 packaged migration SQL files, no new Agents DB migration.
This RC consumes that contract. It does not build the artifact.

Browser path remains: Browser → Vercel server routes → Agents API → Native / Discovery APIs.
