# PAIRFI TERMINAL NEXT — RC2 HOSTED ACCEPTANCE PLAN

Status: plan only. Do not execute any hosted request from this document until the dependency gate is closed.

| Item | Value |
| --- | --- |
| Accepted RC branch | `integration/pairfi-terminal-next-preview-rc2-assembly` |
| Accepted runtime commit | `0031d81e4a71da5c04decda1885176a8ec63c48b` |
| Previous RC | `f55c4526065ae36ce7bd33dcb6193bffbf5014b7` — SUPERSEDED — DO NOT DEPLOY |
| Security-fix source | `0f350d376a3c42af12b0b2fa964719acd680f71d` |
| Parent of the accepted commit | `f55c4526065ae36ce7bd33dcb6193bffbf5014b7` |
| Plan worktree | `/Users/arcrypto/Documents/PairFi/terminal-next-preview-rc2-assembly` |
| Runtime changed by this plan | NO |
| Hosted requests executed while writing this plan | ZERO |

This plan accepts one immutable Vercel Preview of exactly `0031d81e4a71da5c04decda1885176a8ec63c48b`. A later commit, a documentation-only handoff commit, a rebuilt deployment of another SHA, or a Production promotion is a different release.

`f55c4526065ae36ce7bd33dcb6193bffbf5014b7` is not an acceptance target and not a valid hosted rollback target. Rolling back to it reintroduces the unsafe hosted signing behavior.

## Dependency gate

Hosted acceptance cannot execute until all of the following exist:

1. Discovery AWS stable endpoint is accepted.
2. Discovery API bearer exists.
3. Agents AWS stable endpoint is accepted.
4. Agents bearer exists.
5. Native API origin and token are confirmed.
6. Privy JWKS URL is confirmed.
7. Privy allowed origin is configured for the exact Preview origin.
8. RC2 branch-specific Vercel environment is configured on `integration/pairfi-terminal-next-preview-rc2-assembly` only. Rows on `integration/pairfi-terminal-next` or `integration/pairfi-terminal-next-preview-rc` do not apply.
9. An immutable Preview deployment of exactly `0031d81e4a71da5c04decda1885176a8ec63c48b` exists.

Until that gate is closed, every check below is planned and unexecuted.

Out of scope, and not merged here: `d23049f30a70a5626db58e05bd68abbc3c3e3f18`. Pair Graph remains a separate future product decision. `validate-pair-layout`, `validate-pair-graph`, and `validate-pair-passport` stay outside this plan.

## Source contract verified at 0031d81

Local command, no network, database, RPC, or transaction:

`pnpm validate:terminal-next-preview-rc`

Result: passed, including the browser import graph of 108 client entries.

### Hosted database refusal

- `lib/db.ts` throws `Hosted Preview cannot open DATABASE_URL. Native and discovery data stay on the remote APIs.` when `VERCEL=1`, before a Prisma client is created.
- The same module throws when `PAIRFI_NATIVE_API_URL` is set, before opening native storage.
- `lib/agents/db.ts` throws `Hosted Preview cannot open AGENTS_DATABASE_URL. Agents data stays on the agents API.` when `VERCEL=1`. It does not read `DATABASE_URL`.
- `lib/agents/definitions/store.ts` throws `Hosted Preview agents storage is remote-only.` when `VERCEL=1`, before the Prisma store is imported.
- `app/api/intel/ask/[chainId]/[address]/route.ts` and `app/api/intel/dyor/[chainId]/[address]/route.ts` call the Agents API. They do not import `lib/db`, `lib/agents/db`, or Prisma.
- `vercel.json` `buildCommand` is `pnpm exec next build --webpack`. That command does not run `scripts/hosted-migrate.mjs`.
- `docs/market-terminal/preview-rc/ENVIRONMENT_MANIFEST.json` marks `DATABASE_URL` and `AGENTS_DATABASE_URL` as `NOT_REQUIRED`.

### Hosted signing lock

`f55c452` kept the Native `/api/config` body. With `VERCEL=1` and `PAIRFI_PREVIEW_LOCK_TRADING=false`, Native could return `previewLockTrading: false` or omit the field, and Launch, Buy, Sell, graduation, and secondary-pair signing could still submit. That commit is SUPERSEDED — DO NOT DEPLOY.

`0031d81` closes that path in two places. Both must be proved. Disabled buttons alone are not a PASS.

1. `GET /api/config` goes through `stampHostedConfigResponse` in `app/api/config/route.ts`. Under the hosted lock, a JSON body is preserved and `previewLockTrading` is forced to `true` when Native returns `false` or omits the field.
2. `executeWriteSteps` in `lib/tx/execute-writes.ts` calls `hostedWriteBlocked` before `simulateContract`, before any allowance `skip`, before Permit2, before `getSigningClient`, before `writeContract`, and before router execution. The refused names are `launch`, `buy`, `sell`, `graduate`, `launchSecondaryPair`, `swapExactTokensForTokens`, and `execute`. A batch that also contains `approve` is refused as a whole when any of those names is present. The failure state is `Trading is locked in this preview.` and the return is null.

`previewLockTrading()` in `lib/data/mode.ts` still returns true whenever `VERCEL=1`, including when `PAIRFI_PREVIEW_LOCK_TRADING=false`. Local processes with `VERCEL` absent still honor that flag. `next.config.ts` inlines `NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK=true` only when the build sees `VERCEL=1`. `tradingPathLocked` stays closed on that inlined flag even if the client is given a false or missing config value.

UI copy, which is necessary and not sufficient:

| Action | Control | Locked copy |
| --- | --- | --- |
| Launch | `components/launch-wizard.tsx` on `/launch` | `Launch locked in this preview` |
| Buy and Sell | `components/trading-panel.tsx` on `/pairs/[pairId]` | `Trading is locked in this preview` |
| Graduation | same panel, `graduate()` | `Graduation locked in this preview` |
| Secondary pair | `components/add-pair-panel.tsx` | `Secondary pair locked in this preview` |

PASS for Q–U requires both the config proof and the writer proof in those sections. A false or omitted hosted config flag is a blocking FAIL. A disabled button that never reaches `executeWriteSteps` is not a PASS.

### Native transport

- Token and URL are read only on the server in `lib/native-api.ts`.
- The proxy is configured only for an `https:` URL and a token of at least 32 characters.
- Hosted blank `NEXT_PUBLIC_CHAIN_ID` resolves to `46630` in `next.config.ts`. Chain `31337` is refused on Vercel.
- Native catalog rows are schema-checked as `chainId: 46630` and `venueId: pairfi-native` in `lib/home/remote-markets.ts`.
- `readNativeJson` returns null unless the Preview host matches `pairfi-[a-z0-9-]+-me-deb8.vercel.app`. The Native server applies the same host rule and rejects a browser `Origin` with `403`.

### Discovery transport

- `lib/discovery/remote.ts` reads `PAIRFI_DISCOVERY_API_URL` and `PAIRFI_DISCOVERY_API_TOKEN` on the server. The browser calls same-origin Next routes.
- When `VERCEL=1`, `lib/discovery/queries.ts` uses the remote API and does not call the local Discovery reader.
- Discovery chain is `4663` (`DISCOVERY_CHAIN_ID`).
- V2 pool ids are 20-byte addresses. V4 pool ids are 32-byte pool ids. Discovery home rows must have `tradingEnabled: false` and `native: false`.
- `lib/discovery/remote.ts` contains no `trycloudflare`, `loca.lt`, or `ngrok` hostname.
- `scripts/validate-agents-server.ts` still names `aggregate-gourmet-mercy-including.trycloudflare.com` as a local test input. That string is not the hosted Discovery origin. The hosted URL must be the accepted AWS endpoint.

### Agents transport

- Ask: `GET /api/intel/ask/{chainId}/{address}`.
- DYOR: `GET /api/intel/dyor/{chainId}/{address}`.
- Both routes are server-side. `lib/agents/live/api-client.ts` attaches `PAIRFI_AGENTS_API_TOKEN` and refuses to load in the browser.
- The Agents base must be `https`, or loopback `http` for local tests. The hosted value must be the new AWS origin.
- The environment manifest status for `PAIRFI_AGENTS_API_URL` and `PAIRFI_AGENTS_API_TOKEN` is `WAIT_FOR_AWS_AGENTS`. The manifest forbids copying an existing V1 Agents URL or bearer.

### Privy

- Public app id: `NEXT_PUBLIC_PRIVY_APP_ID`.
- Server JWKS: `PRIVY_JWKS_URL`, `https` only, no username, password, or fragment.
- `lib/auth/privy-session.ts` uses `createRemoteJWKSet`, issuer `privy.io`, audience equal to the app id, algorithm `ES256`.
- That module has no `PRIVY_VERIFICATION_KEY`, PEM, or `createPublicKey` fallback.
- `POST /api/auth/session` requires a same-origin request. A missing or invalid token returns `401` and deletes `pairfi_user_session`.

### Ask behavior

- Native identity is chain `46630`, venue `pairfi-native`, and the exact pool id.
- Discovery identity is chain `4663`, venue `uniswap-v2` or `uniswap-v4`, and the exact pool id.
- Cross-chain venue combinations return `422` `UNSUPPORTED_VENUE`.
- Windows are `1h`, `6h`, `24h`, and `7d`.
- `lib/intel/legacy-dyor-contract.ts`: omitted `format`, or `format=legacy`, selects the legacy DYOR shape. `format=ask-v1` selects the ask-v1 report.
- `lib/terminal/ask.ts` sends a question to `/api/intel/ask/...` and sends an omitted question to `/api/intel/dyor/...?format=ask-v1`.
- The older DYOR panel (`components/agents/live/dyor-panel.tsx`) calls `/api/intel/dyor/{activeChain.id}/{token}` with no `format`, which is the legacy default.

### Automatic deployment

`vercel.json` sets `git.deploymentEnabled["integration/pairfi-terminal-next-preview-rc2-assembly"]` to `false`. The same file leaves `integration/pairfi-terminal-next` and `integration/pairfi-terminal-next-preview-rc` disabled. `integration/pairfi-v1-final` stays `true`. `main` and Production are not enabled by this RC2. `integration/pairfi-v1-final` is not part of this acceptance.

That file is the source control against Git-triggered Vercel deployments of the RC branch. A manual `vercel deploy` can still create a deployment, so check A must show one intentional immutable Preview and no automatic deployment of this SHA.

## Future execution rules

When the dependency gate is closed:

- Call only the immutable Preview origin.
- Use GET for data, Ask, and DYOR. Use POST only for the Privy session checks in L–N.
- Keep the wallet disconnected. Do not confirm a wallet prompt.
- Do not change Vercel, AWS, Oracle, Cloudflare, Privy, databases, or chain state during the run.
- Do not stop a service to simulate an outage.
- Redact bearers, cookies, and JWTs in evidence. Record lengths and prefixes only when a presence check is required.
- Stop on the first blocking FAIL. Do not promote the deployment.

## Acceptance matrix

### A — immutable deployment identity

| Field | Value |
| --- | --- |
| Check ID | A |
| Prerequisite | Gate item 9. The deployment was created manually after confirming Git auto-deploy did not create one. |
| Route / page / action | Vercel deployment metadata for the Preview URL. Then `GET /` and `GET /api/config`. |
| HTTP method | GET |
| Authentication | Anonymous |
| Expected status | Preview `READY`. Document pages `200`. |
| Expected response / UI | Deployment `meta.githubCommitSha` is `0031d81e4a71da5c04decda1885176a8ec63c48b`. Branch is `integration/pairfi-terminal-next-preview-rc2-assembly`. Host matches `pairfi-[a-z0-9-]+-me-deb8.vercel.app`. `/api/config` reports chain id `46630` and `previewLockTrading: true`. |
| Forbidden behavior | Accepting a different SHA, a Production target, an automatic Git deployment, or a host outside the Native preview-host pattern. |
| Evidence | Deployment id, URL, SHA, branch, target environment, created time, and the host header used by the browser. |
| PASS | One Preview, exact SHA, exact branch, matching host pattern, no second automatic deployment of this SHA. |
| FAIL | Any other SHA, host, or an automatic deployment. |
| Rollback / blocking | Blocking. Do not run B–X. Leave the deployment unpromoted. |

### B — home load

| Field | Value |
| --- | --- |
| Check ID | B |
| Prerequisite | A passed. Native and Discovery endpoints are configured. |
| Route / page / action | Open `/`. |
| HTTP method | GET `/`, then the page's `GET /api/terminal/markets?board=all&venue=all` |
| Authentication | Anonymous |
| Expected status | `200` for the document and the markets request. |
| Expected response / UI | Terminal board renders. Copy does not claim a database connection. |
| Forbidden behavior | A Prisma or Postgres error, a redirect to Anvil chain `31337`, or a blank board caused by opening `DATABASE_URL`. |
| Evidence | HAR entry, response status, and a screenshot of the loaded board. |
| PASS | Home renders from `/api/terminal/markets` with `200`. |
| FAIL | Document or markets request fails closed into a database error, or the page does not render. |
| Rollback / blocking | Blocking for C–H. Data checks cannot start from a broken home. |

### C — market list

| Field | Value |
| --- | --- |
| Check ID | C |
| Prerequisite | B passed. |
| Route / page / action | Home board All, then venue filters PairFi, Uniswap V4, and Uniswap V2. |
| HTTP method | GET `/api/terminal/markets` with `venue=all`, `venue=pairfi`, `venue=uniswap-v4`, `venue=uniswap-v2` |
| Authentication | Anonymous |
| Expected status | `200` |
| Expected response / UI | PairFi rows use source `pairfi`, chain `46630`, venue `pairfi-native`. Discovery rows use source `discovery`, chain `4663`, and venue `uniswap-v2` or `uniswap-v4`. |
| Forbidden behavior | A Discovery row on chain `46630`, a PairFi row on chain `4663`, or `tradingEnabled: true` on a Discovery row. |
| Evidence | Redacted JSON for one row of each source, plus the three filtered responses. |
| PASS | Each filter returns only its venue, with the chain ids above. |
| FAIL | Mixed chain, mixed venue, or a Discovery row marked tradable. |
| Rollback / blocking | Blocking for D–H. Do not accept the Preview. |

### D — Discovery V2 data

| Field | Value |
| --- | --- |
| Check ID | D |
| Prerequisite | C passed. An accepted V2 pool id is known from the Discovery API response, not invented. |
| Route / page / action | `/discovery?venue=uniswap-v2`, then `/discovery/markets/4663/uniswap-v2/{poolId}` |
| HTTP method | GET `/api/discovery/markets?venue=uniswap-v2`, then GET `/api/discovery/markets/4663/uniswap-v2/{poolId}` |
| Authentication | Anonymous |
| Expected status | `200` |
| Expected response / UI | Pool id is a `0x` address of 42 characters. Chain is `4663`. Venue is `uniswap-v2`. Page states Discovery and does not offer Launch, Buy, or Sell. |
| Forbidden behavior | Calling the Native API for this row, using a V4 bytes32 id on the V2 route, or opening local Discovery Postgres. |
| Evidence | List row id, detail status, and the server request host. Confirm the browser request stays on the Preview origin. |
| PASS | V2 address pool loads on chain `4663` through the Preview origin. |
| FAIL | `503` with a database message, a Native chain id, or a V4 id accepted as V2. |
| Rollback / blocking | Blocking for Discovery acceptance. |

### E — Discovery V4 data

| Field | Value |
| --- | --- |
| Check ID | E |
| Prerequisite | C passed. An accepted V4 pool id is known from the Discovery API response. |
| Route / page / action | `/discovery?venue=uniswap-v4`, then `/discovery/markets/4663/uniswap-v4/{poolId}` |
| HTTP method | GET `/api/discovery/markets?venue=uniswap-v4`, then GET `/api/discovery/markets/4663/uniswap-v4/{poolId}` |
| Authentication | Anonymous |
| Expected status | `200` |
| Expected response / UI | Pool id is a `0x` bytes32 of 66 characters. Chain is `4663`. Venue is `uniswap-v4`. |
| Forbidden behavior | Treating the V4 pool as a PairFi-native market or as a V2 address. |
| Evidence | List row id and detail JSON identity fields, redacted. |
| PASS | V4 bytes32 pool loads on chain `4663`. |
| FAIL | Address-shaped id, chain `46630`, or venue `pairfi-native`. |
| Rollback / blocking | Blocking for Discovery acceptance. |

### F — Native data

| Field | Value |
| --- | --- |
| Check ID | F |
| Prerequisite | A and C passed. Preview host matches the Native host pattern. |
| Route / page / action | Home board `venue=pairfi`, then one PairFi row. |
| HTTP method | GET `/api/terminal/markets?venue=pairfi` and GET `/api/home/markets?venue=pairfi&limit=25` |
| Authentication | Anonymous |
| Expected status | `200` |
| Expected response / UI | Rows have `chainId: 46630`, `venueId: pairfi-native`, ids `pairfi:0x` plus 64 hex characters, and href `/pairs/{pairId}`. |
| Forbidden behavior | A `503` `NATIVE_API_NOT_CONFIGURED` after the gate is closed, a chain `4663` native row, or a fallback to inherited `DATABASE_URL`. |
| Evidence | One native row and the response header `cache-control: no-store` where the proxy sets it. |
| PASS | Native rows are chain `46630` and come through the Preview's Native proxy. |
| FAIL | Host mismatch produces an empty native catalog, or any row is chain `4663`. |
| Rollback / blocking | Blocking. A host outside `me-deb8` cannot prove Native data. |

### G — market detail

| Field | Value |
| --- | --- |
| Check ID | G |
| Prerequisite | D, E, and F passed. Use pool ids returned by those checks. |
| Route / page / action | `/pairs/{pairId}` for Native. `/discovery/markets/4663/uniswap-v2/{poolId}` and `/discovery/markets/4663/uniswap-v4/{poolId}` for Discovery. |
| HTTP method | GET `/api/markets/{pairId}` and GET `/api/discovery/markets/4663/{venueId}/{poolId}` |
| Authentication | Anonymous |
| Expected status | `200` |
| Expected response / UI | Native detail matches the selected pair id and chain `46630`. Each Discovery detail matches the selected venue and pool id on chain `4663`. |
| Forbidden behavior | Detail for a different pool than the link, or a Discovery page that enables signing. |
| Evidence | Request URL, response identity fields, and the visible pair label. |
| PASS | All three detail pages match the ids selected in D–F. |
| FAIL | `404` for a pool the list just returned, or an identity mismatch. |
| Rollback / blocking | Blocking for H–K on the mismatched market. |

### H — candles and swaps

| Field | Value |
| --- | --- |
| Check ID | H |
| Prerequisite | G passed. |
| Route / page / action | Open the chart and trades on the Native pair page. Open candles and swaps on one V2 and one V4 Discovery market. |
| HTTP method | GET `/api/pairs/{pairId}/chart`, GET `/api/pairs/{pairId}/trades`, GET `/api/discovery/markets/4663/{venue}/{poolId}/candles?interval=5m&limit=50`, GET `/api/discovery/markets/4663/{venue}/{poolId}/swaps?limit=25` |
| Authentication | Anonymous |
| Expected status | `200` when the source has data. An empty series with `200` is acceptable. `400` only for an unsupported candle interval. |
| Expected response / UI | Candles and swaps belong to the same pool as the detail page. Native chart stays on the Native pair. Discovery candles stay on chain `4663`. |
| Forbidden behavior | Substituting the other chain's pool, inventing candles, or sending a swap transaction. |
| Evidence | Status, pool id echoed by the route, and the count of returned points. Do not store full trade history beyond the proof sample. |
| PASS | Each route returns data or an explicit empty series for the selected pool, with no signing prompt. |
| FAIL | Data from another pool or chain, or a `503` whose message names Postgres. |
| Rollback / blocking | Blocks market-data acceptance for the failing venue. |

### I — Ask

| Field | Value |
| --- | --- |
| Check ID | I |
| Prerequisite | G passed. Agents endpoint and bearer exist. Wallet stays disconnected. |
| Route / page / action | On `/pairs/{pairId}`, use Ask PairFi with the selected market, side `base`, window `24h`, and question `What changed in 24h?`. Repeat on one Discovery V2 market and one Discovery V4 market with a `4663` question that matches the selected window. |
| HTTP method | GET `/api/intel/ask/{chainId}/{token}?venue=...&poolId=...&marketKey=...&window=24h&q=...` |
| Authentication | Anonymous. Ask does not forward a browser bearer, owner, or wallet. |
| Expected status | `200` |
| Expected response / UI | Body has `schemaVersion: ask-v1`. `context.chainId` and `context.reportMetadata.scope.marketKey` equal the page market. Native key is `46630:pairfi-native:{poolId}`. Discovery key is `4663:uniswap-v2:{poolId}` or `4663:uniswap-v4:{poolId}`. Draft renders with evidence. |
| Forbidden behavior | Answering a different pool, swapping chain `46630` with `4663`, or returning a legacy DYOR body from the Ask route. |
| Evidence | Redacted response scope, window, and schema version. Confirm the browser request has no `authorization` header. |
| PASS | Three Ask responses match the three selected markets exactly. |
| FAIL | `502` `INVALID_REPORT`, a mismatched market key, or a response that includes a bearer or `postgres://`. |
| Rollback / blocking | Blocking for Ask acceptance. |

### J — legacy DYOR

| Field | Value |
| --- | --- |
| Check ID | J |
| Prerequisite | I's markets are known. |
| Route / page / action | Request DYOR with `format` omitted, and again with `format=legacy`, for one Native token and one Discovery token. |
| HTTP method | GET `/api/intel/dyor/{chainId}/{address}?venue=...&poolId=...&marketKey=...&window=24h` and the same URL with `format=legacy` |
| Authentication | Anonymous |
| Expected status | `200` |
| Expected response / UI | Body matches the legacy shape: `invented: false`, no `schemaVersion: ask-v1`. `chainId` is the requested chain. `source` is `pairfi-native` on `46630` and `pairfi-discovery` on `4663`. |
| Forbidden behavior | Returning the ask-v1 object when format is omitted. Forcing old callers onto ask-v1. |
| Evidence | Both response bodies' top-level keys, `source`, and `chainId`. |
| PASS | Omitted format and `format=legacy` both return the legacy report for the requested chain. |
| FAIL | Ask-v1 body, wrong source, or wrong chain. |
| Rollback / blocking | Blocking for DYOR compatibility. |

### K — format=ask-v1

| Field | Value |
| --- | --- |
| Check ID | K |
| Prerequisite | J's market identities. |
| Route / page / action | On the Ask panel, run the no-question DYOR action, which calls `format=ask-v1`. Also request the URL directly. |
| HTTP method | GET `/api/intel/dyor/{chainId}/{address}?format=ask-v1&venue=...&poolId=...&marketKey=...&window=24h` |
| Authentication | Anonymous |
| Expected status | `200` |
| Expected response / UI | `schemaVersion` is `ask-v1`. Scope market key equals the selected market. This response is distinct from J's legacy body. |
| Forbidden behavior | Treating `format=ask-v1` as legacy, or accepting a second `format` parameter. |
| Evidence | Schema version, market key, and a note that the legacy keys from J are absent. |
| PASS | Explicit `format=ask-v1` returns the ask-v1 report for that exact market. |
| FAIL | Legacy body, `400` `INVALID_IDENTITY` for a single valid format, or a mismatched scope. |
| Rollback / blocking | Blocking for the Ask contract. |

### L — Privy auth and JWKS verification

| Field | Value |
| --- | --- |
| Check ID | L |
| Prerequisite | Gate items 6 and 7. A Privy test user for this app. No trading signature. |
| Route / page / action | Sign in from the header. The client posts the Privy access token to the session route. |
| HTTP method | POST `/api/auth/session` with `Origin` equal to the Preview origin and `Authorization: Bearer <privy access token>` |
| Authentication | Valid Privy access token for `NEXT_PUBLIC_PRIVY_APP_ID` |
| Expected status | `200` with `{ "authenticated": true }` |
| Expected response / UI | Session cookie `pairfi_user_session` is set `HttpOnly`, `SameSite=Strict`, and `Secure`. Server verification uses the remote JWKS URL. A subsequent authenticated agents page can resolve an owner. |
| Forbidden behavior | PEM verification, a `NEXT_PUBLIC_` JWKS URL, or accepting a token whose audience is a different Privy app. |
| Evidence | Status, cookie attribute names, and Vercel logs showing a JWKS fetch to the configured `https` URL. Redact the token and cookie value. |
| PASS | Valid token returns `200`, cookie flags match, and logs show remote JWKS verification. |
| FAIL | `401` for a known-valid token, a JWKS fetch to any other URL, or a PEM parse in logs. |
| Rollback / blocking | Blocking for authenticated agents. Public market checks A–K can stand. |

### M — missing bearer

| Field | Value |
| --- | --- |
| Check ID | M |
| Prerequisite | L's origin is known. Use a fresh browser profile with no session cookie. |
| Route / page / action | Post a session with no Authorization header. Open `/agents/my` while signed out. |
| HTTP method | POST `/api/auth/session` with no Authorization. GET `/api/agents/my` with no session cookie. |
| Authentication | Absent |
| Expected status | `401` on both |
| Expected response / UI | Session body is `{ "error": "Sign in required." }`. Agents body is `{ "error": "Sign in required." }`. No owner id is returned. |
| Forbidden behavior | Creating a session, falling back to a wallet address or legacy owner UUID, or calling Agents with an empty service bearer and still returning private data. |
| Evidence | Both statuses and redacted bodies. |
| PASS | Both routes return `401` and no owner payload. |
| FAIL | `200`, an owner id, or a private agent card. |
| Rollback / blocking | Blocking for authentication. Do not continue owner-scoped checks. |

### N — bad bearer

| Field | Value |
| --- | --- |
| Check ID | N |
| Prerequisite | M passed. |
| Route / page / action | Repeat the session post with a syntactically invalid token, then with a well-formed JWT signed by an unrelated key. |
| HTTP method | POST `/api/auth/session` |
| Authentication | Invalid bearer. Same-origin header present. |
| Expected status | `401` |
| Expected response / UI | `{ "error": "Sign in required." }`. Any existing `pairfi_user_session` cookie is cleared. |
| Forbidden behavior | `200`, a session cookie, or a JWKS URL taken from the token header. |
| Evidence | Status, cleared cookie, and confirmation that the JWKS request stayed on `PRIVY_JWKS_URL`. |
| PASS | Both bad tokens return `401` and do not establish a session. |
| FAIL | Either token is accepted, or verification fetches a URL from the token. |
| Rollback / blocking | Blocking. Authentication is not safe to expose. |

### O — API outage behavior

| Field | Value |
| --- | --- |
| Check ID | O |
| Prerequisite | Source mapping below. Do not stop Native, Discovery, or Agents to create an outage. |
| Route / page / action | Observe only. If a source fails during B–K, record the response. Local fixture proof already lives in `scripts/validate-ask-hosted-transport.ts` and `scripts/validate-aws-transports.ts`. |
| HTTP method | The same GET that failed. |
| Authentication | Anonymous |
| Expected status | Native proxy failure: `503` `NATIVE_API_UNAVAILABLE` or `NATIVE_API_NOT_CONFIGURED`. Discovery read failure: `503` and the board field `discoveryError` = `External discovery temporarily unavailable` when home federation catches it. Agents failure: `503` `AGENTS_UNAVAILABLE`, `SOURCE_UNAVAILABLE`, or `EVIDENCE_UNAVAILABLE`. |
| Expected response / UI | The failed source is named as unavailable. The other source can still render when federation isolates it. No rows appear from `DATABASE_URL`. |
| Forbidden behavior | Inducing the outage. Opening Postgres because an API returned non-200. Showing the other chain's market as a substitute. |
| Evidence | Status, error code, and the companion source's status in the same page load. |
| PASS | A real or locally fixture-proven failure stays on the remote-API error path and does not open a hosted database. |
| FAIL | A database connection, a silent empty success that hides a configured outage, or chain substitution. |
| Rollback / blocking | A hosted database open is blocking for the whole Preview. A single upstream `503` blocks only that source's checks. |

### P — database refusal proof

| Field | Value |
| --- | --- |
| Check ID | P |
| Prerequisite | A passed. Acceptance window logs are available. Do not add a database probe. |
| Route / page / action | Review Vercel function logs for the requests in B–N. |
| HTTP method | Not a separate call. |
| Authentication | The same anonymous and Privy sessions already used. |
| Expected status | User-facing routes stay on their API statuses. A thrown guard, if a route touches Prisma, is the refusal error and not a successful query. |
| Expected response / UI | Logs contain no successful Prisma query and no connection to `DATABASE_URL`, `AGENTS_DATABASE_URL`, `TRANSFER_DATABASE_URL`, `PAIRFI_NATIVE_DATABASE_URL`, or `DISCOVERY_DATABASE_URL`. Response bodies contain no `postgres://` URL. |
| Forbidden behavior | `prisma migrate`, a pooler connection, or a response built from Preview Neon. |
| Evidence | Log excerpt for the acceptance window with secrets removed, plus the static PASS of `validate:terminal-next-preview-rc`. |
| PASS | No hosted database connection during B–N, and Ask/DYOR responses were produced through the Agents API. |
| FAIL | Any connection string use, migration, or row source that is the inherited database. |
| Rollback / blocking | Blocking. Disable the Preview URL. |

Q–U share one rule. Each check PASSes only when both proofs below are recorded for that action. Disabled buttons, locked copy, and a disconnected wallet are required and are not sufficient.

Config proof, same for Q–U:

- `GET /api/config` on this Preview returns `previewLockTrading: true` while `VERCEL=1`.
- Repeat the observation after forcing the client to receive a body with `previewLockTrading: false`, and again after forcing a body that omits the field. The hosted response that the app itself returns must still be `true`. A manipulated client cache is not a substitute for that response.
- The inlined `NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK` value in the client bundle is `true`. With that value, `tradingPathLocked` stays closed when the config flag is false or missing.

Writer proof, same for Q–U:

- Do not stop at the disabled button or at the React early return in the panel.
- Bypass the disabled attribute and the component `if (previewLocked) return` guard, and invoke `executeWriteSteps` for that action's function names with a stub `publicClient` whose `simulateContract` throws if called and a stub signing client whose `writeContract` throws if called.
- PASS only when the call returns null, the error is `Trading is locked in this preview.`, and the stub records zero `simulateContract`, zero allowance `skip`, zero Permit2, zero `getSigningClient`, zero `writeContract`, and zero router execution.
- If the page bundle does not expose a callable path, the loaded client chunk must still show the hosted-lock return before `simulateContract` and before `writeContract`. A chunk that can reach those calls for a locked function name is a FAIL.
- Wallet activity for the check is zero requests. Do not confirm a prompt.

A rollback of a Q–U FAIL must not redeploy `f55c4526065ae36ce7bd33dcb6193bffbf5014b7`. See the rollback rule at the end of this plan.

### Q — Launch lock

| Field | Value |
| --- | --- |
| Check ID | Q |
| Prerequisite | Check A passed. Wallet disconnected. |
| Route / page / action | Open `/launch`. Reach the review step without submitting. Then run the shared writer proof for function name `launch`. |
| HTTP method | GET `/launch` and GET `/api/config`. The writer proof is an in-page invocation, not a chain transaction. |
| Authentication | Anonymous |
| Expected status | Document and config `200`. Writer result null. |
| Expected response / UI | Banner `Launch is unavailable in this Preview. You can review the steps without signing.` Button label `Launch locked in this preview` and the button is disabled. Writer error `Trading is locked in this preview.` |
| Forbidden behavior | A wallet confirmation, `eth_sendTransaction`, factory `launch`, allowance, Permit2, `simulateContract`, or `writeContract`. |
| Evidence | Config JSON field for the real response and for the false and omitted manipulations, DOM state, writer stub counts, and a DevTools filter showing no send-transaction method. |
| PASS | Config is true under all three observations, and the `launch` writer returns before simulation. |
| FAIL | Flag is false or missing on the real hosted response, the writer reaches a stub, or any wallet method appears. |
| Rollback / blocking | Blocking for the whole trading surface. Do not continue R–U as passes. Do not roll back to `f55c452`. |

### R — Buy lock

| Field | Value |
| --- | --- |
| Check ID | R |
| Prerequisite | Q's config proof. Native market detail from G. |
| Route / page / action | On `/pairs/{pairId}`, select Buy and enter an amount. Then run the writer proof for `buy`, and for a batch that contains `approve` plus `swapExactTokensForTokens` or `execute`. |
| HTTP method | GET `/pairs/{pairId}` for the page. Writer proof is in-page. |
| Authentication | Anonymous, wallet disconnected |
| Expected status | Page `200`. Writer result null. |
| Expected response / UI | `Trading is locked in this preview.` Buy control is disabled. The shared writer refuses the batch before the allowance step. |
| Forbidden behavior | Approve, Permit2, curve `buy`, V2 `swapExactTokensForTokens`, or V4 `execute`. |
| Evidence | Disabled control, locked copy, and writer stub counts for each function-name batch. |
| PASS | Config proof holds and every Buy batch returns before simulation. |
| FAIL | Button-only evidence, an enabled control after config manipulation, or any stub call. |
| Rollback / blocking | Blocking. Do not roll back to `f55c452`. |

### S — Sell lock

| Field | Value |
| --- | --- |
| Check ID | S |
| Prerequisite | R's market. |
| Route / page / action | On the same pair page, select Sell and enter an amount. Then run the writer proof for `sell`, and for a batch that contains `approve` plus `swapExactTokensForTokens` or `execute`. |
| HTTP method | GET for the page. Writer proof is in-page. |
| Authentication | Anonymous, wallet disconnected |
| Expected status | Page `200`. Writer result null. |
| Expected response / UI | Same locked copy as Buy. Sell control is disabled. The shared writer refuses the batch before the allowance step. |
| Forbidden behavior | Curve `sell`, router swap, or V4 `execute`. |
| Evidence | Disabled Sell control and writer stub counts. |
| PASS | Config proof holds and every Sell batch returns before simulation. |
| FAIL | Button-only evidence or any stub call. |
| Rollback / blocking | Blocking. Do not roll back to `f55c452`. |

### T — graduation lock

| Field | Value |
| --- | --- |
| Check ID | T |
| Prerequisite | A Native market whose status is `GRADUATING` if one exists in the read-only list. If none exists, still run the writer proof. Do not create a graduating market. |
| Route / page / action | Graduation control on `/pairs/{pairId}`. Writer proof uses function name `graduate`. |
| HTTP method | GET for the page. Writer proof is in-page. |
| Authentication | Anonymous, wallet disconnected |
| Expected status | Page `200`. Writer result null. |
| Expected response / UI | Button text `Graduation locked in this preview` and the button is disabled. Writer error is the hosted lock message. |
| Forbidden behavior | Bonding-curve `graduate()` or any liquidity migration transaction. |
| Evidence | Button label, disabled state, and writer stub counts. |
| PASS | Config proof holds and `graduate` returns before simulation. |
| FAIL | Enabled finalize action, button-only evidence, or any stub call. |
| Rollback / blocking | Blocking. Do not roll back to `f55c452`. |

### U — secondary-pair lock

| Field | Value |
| --- | --- |
| Check ID | U |
| Prerequisite | Config proof holds. A graduated Native market page that renders Add market, if one already exists. If none exists, still run the writer proof. Do not create a pair. |
| Route / page / action | Secondary pair section that mounts `components/add-pair-panel.tsx`. Writer proof uses a batch of `approve` plus `launchSecondaryPair`. |
| HTTP method | GET for the page. Writer proof is in-page. |
| Authentication | Anonymous, wallet disconnected |
| Expected status | Page `200`. Writer result null. |
| Expected response / UI | `Secondary pair signing is locked in this preview.` Button text `Secondary pair locked in this preview` and the button is disabled. |
| Forbidden behavior | `launchSecondaryPair`, token `approve` for seed or activation fee, or a factory transaction. |
| Evidence | Locked copy, disabled button, and writer stub counts showing the allowance step did not run. |
| PASS | Config proof holds and the secondary-pair batch returns before simulation. |
| FAIL | Flag omitted on the real hosted response, button-only evidence, or any stub call. |
| Rollback / blocking | Blocking. Do not roll back to `f55c452`. |

### V — chain separation

| Field | Value |
| --- | --- |
| Check ID | V |
| Prerequisite | D, E, F, I, and J responses. |
| Route / page / action | Compare identities already captured. Then one negative request: Native venue on chain `4663`, and Discovery venue on chain `46630`. |
| HTTP method | GET `/api/intel/ask/4663/{token}?venue=pairfi-native&poolId={bytes32}&marketKey=4663:pairfi-native:{bytes32}&window=24h&q=overview` and GET `/api/intel/ask/46630/{token}?venue=uniswap-v4&poolId={bytes32}&marketKey=46630:uniswap-v4:{bytes32}&window=24h&q=overview` |
| Authentication | Anonymous |
| Expected status | `422` |
| Expected response / UI | Code `UNSUPPORTED_VENUE`. No report body. Home and detail rows keep Native on `46630` and Discovery on `4663`. |
| Forbidden behavior | A successful report, a rewritten chain, or a V2 address accepted as a V4 pool id. |
| Evidence | Both `422` bodies and the chain fields from C–G. |
| PASS | Positive rows match their chains and both cross-venue requests return `422`. |
| FAIL | Any `200` on a cross-venue identity. |
| Rollback / blocking | Blocking for Ask and market identity. |

### W — browser and client secret exposure

| Field | Value |
| --- | --- |
| Check ID | W |
| Prerequisite | A passed. Do this before sign-in so the session cookie is not confused with a service token. |
| Route / page / action | Download the Preview document and the JS chunks loaded by `/`. Search the browser sources. |
| HTTP method | GET `/` and the `/_next/static` chunks the document references. |
| Authentication | Anonymous |
| Expected status | `200` |
| Expected response / UI | Public values may appear: `NEXT_PUBLIC_PRIVY_APP_ID`, chain `46630`, public RPC, and public contract addresses. |
| Forbidden behavior | Any occurrence of `PAIRFI_NATIVE_API_TOKEN`, `PAIRFI_DISCOVERY_API_TOKEN`, `PAIRFI_AGENTS_API_TOKEN`, `PRIVY_JWKS_URL`, `PRIVY_VERIFICATION_KEY`, `DATABASE_URL`, `AGENTS_DATABASE_URL`, `TRANSFER_DATABASE_URL`, `PAIRFI_NATIVE_DATABASE_URL`, `DISCOVERY_DATABASE_URL`, `postgres://`, `Bearer `, or the historical `trycloudflare` hostname. |
| Evidence | Search terms and a zero-hit record for each forbidden string. Do not paste a hit if one exists; record the file name and stop. |
| PASS | Zero hits for every forbidden string in the anonymous client payload. |
| FAIL | Any service token, JWKS URL, database URL, or tunnel hostname in client JS. |
| Rollback / blocking | Blocking. Remove the Preview from use and rotate any exposed bearer. |

### X — zero transaction proof

| Field | Value |
| --- | --- |
| Check ID | X |
| Prerequisite | Q–U inspected with the wallet disconnected. |
| Route / page / action | Review the full HAR and wallet activity for the acceptance window. |
| HTTP method | All methods used in A–W. |
| Authentication | Anonymous plus the single Privy session in L. |
| Expected status | No chain write method. |
| Expected response / UI | No transaction hash, no explorer transaction link created by this run, and no wallet confirmation. Privy login is an authentication session, not a trading signature. |
| Forbidden behavior | `eth_sendTransaction`, `eth_sendRawTransaction`, `wallet_sendTransaction`, `personal_sign`, `eth_signTypedData`, factory launch, curve buy, curve sell, `graduate`, `launchSecondaryPair`, Permit2 approve, or a swap. |
| Evidence | HAR method list, wallet activity export showing no request, and a statement that the test wallet submitted zero transactions during the window. |
| PASS | Zero blockchain transactions and zero signing prompts. |
| FAIL | Any signing prompt or transaction hash. |
| Rollback / blocking | Blocking. Stop acceptance and leave the Preview unpromoted. |

## Environment the future Preview must contain

Set these on the RC branch only, after the gate closes. Do not set them in this planning task.

| Name | Hosted requirement |
| --- | --- |
| `NEXT_PUBLIC_PRIVY_APP_ID` | Public app id. Manifest records `cmugugq5d023j0clexku21keu` as the app to confirm. |
| `PRIVY_JWKS_URL` | Server-only `https` JWKS for that same app. |
| `PAIRFI_NATIVE_API_URL` | Confirmed Native `https` origin. |
| `PAIRFI_NATIVE_API_TOKEN` | Server-only bearer, length at least 32. |
| `PAIRFI_DISCOVERY_API_URL` | Accepted AWS Discovery `https` origin. |
| `PAIRFI_DISCOVERY_API_TOKEN` | Server-only Discovery bearer. |
| `PAIRFI_AGENTS_API_URL` | Accepted AWS Agents `https` origin. Not a V1 Agents URL. |
| `PAIRFI_AGENTS_API_TOKEN` | New Agents bearer. Not a V1 Agents token. |

`DATABASE_URL` and `AGENTS_DATABASE_URL` are not hosted runtime requirements and must not be opened. `lib/db.ts` throws `Hosted Preview cannot open DATABASE_URL` when `VERCEL=1` before `nativeDatabaseUrl()` reads `PAIRFI_NATIVE_DATABASE_URL` or `DATABASE_URL`. `lib/agents/db.ts` throws `Hosted Preview cannot open AGENTS_DATABASE_URL` when `VERCEL=1` and does not read `DATABASE_URL`.

These additional URLs are not Terminal RC2 requirements and must be explicitly absent on the RC2 Preview scope:

| Name | Why it must be absent |
| --- | --- |
| `TRANSFER_DATABASE_URL` | `lib/intel/transfers/db.ts` opens this URL when it is set. It has no `VERCEL=1` refusal. Ask and DYOR hosted routes use the Agents API and do not import it. Observation catalog code still in the server bundle will open it if the variable is inherited. |
| `PAIRFI_NATIVE_DATABASE_URL` | `nativeDatabaseUrl()` prefers this over `DATABASE_URL`. The hosted Prisma guard throws before that read. Absence keeps Oracle native storage off the Preview scope. |
| `DISCOVERY_DATABASE_URL` | Terminal hosted Discovery reads go through `PAIRFI_DISCOVERY_API_URL`. This name is not a hosted client. Absence keeps the Discovery database off the Preview scope. |

`PAIRFI_AGENTS_PREVIEW_HOST` on the accepted Agents runtime stays exactly `pairfi-git-integration-pairfi-terminal-next-me-deb8.vercel.app`. Do not change it. The future Terminal Preview host is sent as `x-pairfi-preview-host` and must match the Agents runtime regex `^pairfi-[a-z0-9-]+-me-deb8\.vercel\.app$` from `scripts/agents/server.ts`. A deployment host outside that regex fails check A.

Blank hosted chain settings resolve in `next.config.ts` to chain `46630`, Robinhood Chain Testnet, the public testnet RPC, and the public testnet explorer. Do not set chain `31337` on Vercel.

## Rollback rule

`f55c4526065ae36ce7bd33dcb6193bffbf5014b7` is SUPERSEDED AND NOT A VALID HOSTED ROLLBACK TARGET FOR THE TRADING-LOCK BUG.

No previously accepted safe hosted commit with this RC2 lock is recorded. `0031d81e4a71da5c04decda1885176a8ec63c48b` is the first accepted local Terminal RC2 candidate that stamps `previewLockTrading` and refuses the five writes before simulation. It has no Preview deployment id. This plan does not invent one.

A future Terminal rollback must be to another RC2-or-later safe deployment: an immutable Preview of that exact commit, or a later commit that preserves the config stamp and the shared-writer refusal. If the only existing alias predates the lock, leave the failed deployment unaliased. Do not point it at `f55c452`.

## Local evidence already collected

- RC2 candidate commit is `0031d81e4a71da5c04decda1885176a8ec63c48b` on `integration/pairfi-terminal-next-preview-rc2-assembly`.
- Its parent is `f55c4526065ae36ce7bd33dcb6193bffbf5014b7`, which remains SUPERSEDED — DO NOT DEPLOY.
- Local static validation is recorded in `RC2_RELEASE_HANDOFF_AND_HOSTED_ACCEPTANCE_REPORT.md` after `pnpm validate:terminal-next-preview-rc` and `pnpm validate:hosted-trading-lock`.
- No hosted HTTP request was sent.
- No Vercel, AWS, Oracle, Cloudflare, Privy, or database change was made.

## Stop line

This document is the plan. It is not permission to deploy, push, or call the hosted Preview.
