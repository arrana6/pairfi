# Terminal Next Preview RC — runtime provenance

Local branch: `integration/pairfi-terminal-next-preview-rc`.
Pushed: NO. Deployed: NO.

The runtime base is existing commit `b06be30f296a92f6531a8d2cc97c5b453eb68c20`.
That commit's parent is the accepted Ask integration candidate `16c8b6590dc72016dd31c1e39f2345c1c93367c5`.
This assembly adds only the hosted signing lock, the RC auto-deploy entry, the static RC validator, and these manifests.

## Why this base

`integration/pairfi-terminal-next` is checked out at `e602f70e0808e099157920a19f6f52925d087f3f` and is dirty.
That checkout is behind `origin/integration/pairfi-terminal-next` at `c000cf54f52c14289a2b68ee639f2ef79acce107`.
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

## Agents consumer compatibility

Accepted Agents artifact SHA-256: `f898126a2bdb19850b8b026c4be638663e4a4fb4c77d2ea5b6b5603c49a12a3f`.
Artifact source: `c465a5157a56c00fad9da20101c1d55b3e012de4`.
Agents migration contract: 17 accepted entries, 0 packaged migration SQL files, no new Agents DB migration.
This RC consumes that contract. It does not build the artifact.

Browser path remains: Browser → Vercel server routes → Agents API → Native / Discovery APIs.
