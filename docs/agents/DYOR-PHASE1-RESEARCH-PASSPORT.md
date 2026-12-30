# DEXOMO DYOR Phase 1: Research Passport

Status: implemented locally and fixture-tested. Not deployed. Not LLM-powered.
Baseline: `experiment/dexomo-monochrome` @ `bf9a5fd6147eb944883b9f97ae97ae0e1af832ba`.
Out of scope here: Phase 2 (Wallet Intelligence), Phase 3 (LLM analyst), Phase 4 (saved research), and Pair Builder.

## 1. What it is

The Research Passport is an additive response format on the existing DYOR route:

```
GET /api/intel/dyor/{chainId}/{tokenAddress}?format=research-passport-v1[&window=1h|6h|24h|7d][&venue=..&poolId=..|&marketKey=..][&external=0|1]
```

- The Next route validates the request with the existing `parseReportRequest`, fetches the existing **ask-v1** report from the Agents API (`readRemoteDyorReport`), validates it with `validateHostedDyorReport`, then derives the passport locally with `buildResearchPassport` (`lib/intel/research-passport.ts`).
- No new upstream endpoint, engine or data source. The Agents API never sees `research-passport-v1`.
- `legacy` (default) and `ask-v1` formats are unchanged. The current UI keeps working.
- The builder is pure and deterministic: no I/O, no model, no storage. It runs `researchPassportSchema.parse` and `assertNoInvestmentAdvice` on its own output, and the route runs `assertNoInvestmentAdvice` again.

## 2. Contract (`research-passport-v1`)

Top level: `schemaVersion`, `basedOn` (ask-v1 status, `retrievedAt` = report `generatedAt`, window, external), `method` (`deterministic-evidence-rules`), `subject` (chainId, chainLabel, `dataPlane` = `discovery` for 4663 or `native` for 46630, token, scope, marketKey), `recency`, sections A to G, `execution` (`trading: "locked"`, `signing: "locked"`), `disclaimers`.

Every fact is `{ value, state, evidenceIds, observedAt, reason }`. `state` is one of:

| state | meaning |
| --- | --- |
| `verified` | complete, high-quality evidence (e.g. authoritative market identity) |
| `partial` | real evidence that is bounded or lacks a source snapshot time (e.g. explorer record, holder sample) |
| `unverified` | value reported, but its support is incomplete or low quality (e.g. index price with incomplete coverage) |
| `unknown` | not established; `value` is `null` and `reason` says why |

| Section | Field | Content |
| --- | --- | --- |
| A | `tokenIdentity` | chainId, address, name/symbol (index-reported; `partial` only when the explorer record matches), decimals and totalSupply (explorer or Native holder sample), explorer and DEXOMO references |
| B | `contractEvidence` | explorer source-verification flag and creator when present; permission checks (owner, mint, pause/blacklist, upgradeability, fees) always `unknown` with reason "not evaluated" |
| C | `marketIntelligence` | up to 3 contributing markets with venue labels and DEXOMO links; key metrics per market with state, `observedAt` (from cited evidence timestamps only) and recency; up to 18 observed swaps (tx hash, block, time, buy/sell-side, explorer link); activity counts; coverage (truncation, selection policy, limitations, gaps, contradictions) |
| D | `holderEvidence` | holder count/growth only if reported; Native bounded sample size; concentration always `unknown`; `walletAttribution: "not-in-scope-phase-1"`; no holder wallets are copied |
| E | `riskAndUncertainty` | typed observations (`historical_data`, `missing_liquidity`, `unavailable_24h_metric`, `unverified_price`, `missing_price`, `holder_unknown`, `contract_unknown`, `truncated_scope`, `source_unavailable`, `contradiction`, `external_disabled`, `identity_unverified`), severity `info` or `caution`, and an explicit `unknowns` list. No scores. |
| F | `evidenceLedger` | up to 300 entries: evidence ID, source, source type, chain, reference (transaction, market, contract or external, with an explorer URL where applicable), block number, `observedAt` (source time), `retrievedAt`, verification state, and up to 6 claims or metrics each entry supports; plus source statuses with block watermarks |
| G | `suggestedResearch` | up to 8 priority-ordered questions, each with why it matters, a basis (`evidence` with IDs, or `missing_data` with a reason) and a link restricted to a relative DEXOMO path or an approved explorer origin |

## 3. Truthfulness rules

- **Recency** uses only source timestamps (DEXOMO index evidence `timestamp`, source `sourceTimestamp`). Retrieval times are never treated as observations.
- `recent` only if the latest source observation is within 15 minutes of retrieval (the same gate Ask uses). Otherwise it is `historical`, and the note reads "Historical data: the latest source observation is ...". Future timestamps more than 60 s ahead give `unknown`.
- The restored Discovery dataset (metricsAsOf around 23 and 24 Nov 2026) therefore always renders as historical. No string in the passport says "live", "real-time" or "right now" (this is tested).
- Null metrics stay `null` and `unknown`. `compareToMinimum(null, x)` returns `"unknown"`, never `"meets"`. Missing liquidity, uncertified 24h volume and price change, missing holder growth and unverified price each produce explicit observations.
- **4663 vs 46630:** the passport inherits ask-v1 isolation. Evidence chain and market must match the request. A 4663 report returned for a 46630 request is rejected with `502 INVALID_REPORT`. Native requests without a Native source fail with `503 SOURCE_UNAVAILABLE` and never read Discovery.
- No buy/sell language, scores or advice. `assertNoInvestmentAdvice` is preserved and enforced. Injected advice in upstream text makes the build throw.

## 4. Reliability and security

| Control | Where | Behaviour |
| --- | --- | --- |
| Public rate limit | Next route (`takePublicRateLimit`) | Passport: new `research` bucket, 30/min per client. Other DYOR formats: `dyor`, 240/min. Ask: `ask`, 240/min. 429 `RATE_LIMITED` with `Retry-After`. Memory counter per Vercel instance unless `REDIS_URL` is set (existing shared Redis counter). |
| Input validation | `parseReportRequest` | Chain must be 4663 or 46630, 40-hex address, window, venue/pool/marketKey consistency, duplicate params rejected. Errors return before any upstream call. |
| Timeouts / size | existing | BFF to Agents: 12 s (`REPORT_TIMEOUT_MS`), 2 MB response cap, `redirect: "error"`. Agents builder: 10.5 s overall, explorer reads 3.5 s. Passport arrays and strings are bounded by schema. |
| Upstream bearer | existing `callAgentsApi` | Server-only `PAIRFI_AGENTS_API_TOKEN` (≥32), https or loopback only. Responses containing the bearer are rejected. Browser `Authorization` is never forwarded. |
| Build cap | Agents API (`lib/intel/report-cache.ts`) | At most `PAIRFI_AGENTS_DYOR_MAX_INFLIGHT` distinct report builds at once (default 4, max 32). Excess builds return 429 `RATE_LIMITED`. Identical concurrent requests are coalesced. Legacy builds share the cap. |
| Evidence-aware cache | Agents API | Off by default. With `PAIRFI_DYOR_CACHE_TTL_MS` (≤ 300000), keyed only by chain\|token\|market\|window\|external. Recent evidence is held ≤ 20 s. Unavailable reports and errors are never cached. Bounded to 100 entries of ≤ 1 MB each. Returns deep clones. **Process-local:** valid for the single Agents API process, not across Vercel instances. |
| Source failures | existing | Mapped to `SOURCE_UNAVAILABLE`, `EVIDENCE_UNAVAILABLE`, `AGENTS_UNAVAILABLE`, `INVALID_REPORT` or `RATE_LIMITED` with `Cache-Control: no-store`. |
| Third-party providers | existing | Only Blockscout and CoinGecko (free, when `external=1`) and link parsing. CMC and X are env-gated, and the AWS config strips their keys. No new provider and no AI provider. |

### Exact-host allowlist (`lib/agents/live/allowed-hosts.ts`)

- Replaces the former team-scoped regex `^pairfi-[a-z0-9-]+-me-deb8\.vercel\.app$` in `scripts/agents/server.ts`.
- Allowed hosts are the union of `PAIRFI_AGENTS_ALLOWED_HOSTS` (comma-separated exact lowercase hostnames, ≤ 16) and the existing `PAIRFI_AGENTS_PREVIEW_HOST`.
- Fail-closed:
  - A malformed entry (wildcard, scheme, port, path, uppercase, IP, empty or trailing comma, or a bare suffix such as `vercel.app`) disables the whole list.
  - Nothing is allowed when nothing is configured.
- The legacy team pattern only applies with `PAIRFI_AGENTS_LEGACY_PREVIEW_HOSTS=1`. That key is not accepted by the AWS runtime config.
- The order is unchanged: bearer (401) → Origin refusal (403) → host (403 `preview_host_required`) → reviewer and owner checks. The local-test loopback exception is unchanged.
- `scripts/agents/aws/config.mjs` accepts the optional validated keys `PAIRFI_AGENTS_ALLOWED_HOSTS`, `PAIRFI_DYOR_CACHE_TTL_MS` and `PAIRFI_AGENTS_DYOR_MAX_INFLIGHT`. No live configuration was changed.

## 5. UI contract (existing monochrome DYOR interface; additive)

Preserve: white DEXOMO logo, Monochrome V2 tokens (`pf-*` classes), token terminal, Search, Compare, Agents, trading locks. Do not add a new dashboard.

1. **Fetch:** in `components/terminal/token-agent-workspace.tsx` (DYOR action, currently `/api/intel/dyor/${DISCOVERY_CHAIN_ID}/${address}`) and `components/agents/live/dyor-panel.tsx`, append `?format=research-passport-v1` (plus `marketKey` when the terminal has a selected market). Keep the legacy fetch as a fallback only for `400 INVALID_IDENTITY` caused by an older backend.
2. **Header line:** `subject.chainLabel` · `subject.dataPlane` · short token address · "Rules-based research" (never "AI" or "LLM").
3. **Recency banner (always visible, first):** if `recency.label === "historical"`, show "HISTORICAL · latest source observation {latestObservationAt}" in the user's locale, with `recency.note`. If `unknown`, show "RECENCY UNKNOWN". If `recent`, show "Observed {age} ago". Never render "live".
4. **State chips (monochrome only):** VERIFIED = solid white, PARTIAL = outlined, UNVERIFIED = dashed outline, UNKNOWN = grey text "Unknown". Unknown facts show "Unknown" and `reason` in a tooltip or secondary line. Never show `0` or `—` as a value for `null`.
5. **Sections A to G** as existing collapsible terminal panels in this order. A, B and E open by default. C and F collapsed with counts. Tables use existing table styles. Metric rows show value + unit + chip + `observedAt`. Swap rows link `explorerUrl` (external, `rel="noopener noreferrer"`).
6. **Evidence:** each fact or observation with `evidenceIds` shows a small "[n] evidence" affordance that scrolls to or highlights ledger rows. Ledger columns: Source · Reference · Block · Observed · Verification · Supports.
7. **Suggested research:** numbered list (priority). The link uses the Next `<Link>` for `kind: "dexomo"` and an external anchor for `kind: "explorer"`. No trade or buy buttons next to it.
8. **Footer:** render `disclaimers`. Keep the existing trading-locked notice. Do not render any execution control from this panel.
9. **Errors:** map `code` to copy:
   - `RATE_LIMITED`: "Too many requests, retry in {Retry-After}s"
   - `AGENTS_UNAVAILABLE`: "Research service not connected"
   - `SOURCE_UNAVAILABLE`: "Source unavailable for this chain". For 46630, say Native is unavailable and do not offer Discovery data.
   - `EVIDENCE_UNAVAILABLE`, `MARKET_NOT_FOUND`, `AMBIGUOUS_MARKET`, `INVALID_IDENTITY`, `UNSUPPORTED_CHAIN`, `INVALID_REPORT`: neutral copy, `no-store`.

## 6. Tests

`npm run -s validate:dyor-research-passport` (`scripts/validate-dyor-research-passport.ts`, fixtures in `scripts/fixtures/research-passport/reports.ts`) runs 19 deterministic checks. No network, DB, paid API or model is used. They cover:
- historical markets, identity and supply, missing holders, missing liquidity, unavailable 24h metrics and unverified price
- unsupported chain, invalid address, missing upstream, 4663/46630 separation
- unauthorized host, auth rejection, rate limiting, cache isolation
- evidence links, suggestions, no investment advice, no trading/signing and no LLM claims
