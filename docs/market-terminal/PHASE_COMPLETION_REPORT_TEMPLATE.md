# PairFi Terminal Phase Completion Report Template

This template is mandatory for every future PairFi Terminal / Intelligence / Agents / Alerts / Markets implementation report.

Reference contract:
- `docs/market-terminal/NORTH_STAR_PRODUCT_CONTRACT.md`

A technical PASS is not sufficient. Every report must answer the product-completion questions below with evidence.

---

## 1. Build / Environment Identity

- Branch:
- Commit / RC:
- Environment:
- Date:
- Services involved:
- Chain / chain ID:
- Relevant market IDs / pool IDs / agent IDs:
- Deployment URL(s), if applicable:

## 2. North Star Traceability

### Exact Product Contract requirements touched
List the exact Product Contract sections and acceptance flows affected.

### Acceptance flow(s) improved
Use the contract flow names, e.g.:
- FLOW A — Market monitoring
- FLOW B — Discovery Agent
- FLOW C — Why Now / DYOR
- FLOW D — Wallet intelligence
- FLOW E — Social intelligence
- FLOW F — Notification
- FLOW G — Create Pair / Market
- FLOW H — Login / persistence
- FLOW I — Whole-chain coverage proof
- FLOW J — Wrong-chain / safety
- FLOW K — Portfolio continuity
- FLOW L — Outage, restart, and correction

## 3. Does This Materially Improve the Trader Experience?

Answer **YES / PARTIAL / NO**.

Explain the user-visible improvement in trader terms, not implementation terms.

Bad:
- Added endpoint.
- Added table.
- Worker returns 200.

Good:
- A trader can now attach a liquidity watch to an exact market, close the browser, and later see a persisted signal with the measured liquidity change and source evidence.

## 4. What Remains Missing?

List every missing part between the current implementation and the full end-to-end Product Contract flow.

Classify each as:

- BLOCKER — prevents the declared flow from being usable.
- REQUIRED — flow works partially but does not satisfy the Product Contract.
- LATER — outside this phase but still required by the North Star.

Do not hide:
- unsupported protocols
- stale data
- missing history
- unavailable social sources
- missing wallet attribution
- partial chain coverage
- missing notification delivery
- UI gaps
- restart/reorg gaps
- auth/ownership gaps

## 5. Trader Usability

Status must be one of:

- NOT USABLE
- TECHNICALLY IMPLEMENTED ONLY
- PARTIALLY USABLE
- TRADER-USABLE
- LIVE ACCEPTED

Answer:

1. Can a normal trader reach the feature through the product UI?
2. Can they understand what it is showing without internal tooling?
3. Does it use real market identity and real source data?
4. Does it preserve the user's context through the full flow?
5. Does it work after browser close/reopen where persistence is promised?
6. Are stale/unavailable/partial states honestly visible?
7. Are failure states understandable and recoverable?

If any required user step still needs SQL, curl, SSH, a developer console, or manual database editing, do not mark the flow trader-usable.

## 6. Real-Data Proof

For every principal claim, provide inspectable evidence.

Required where applicable:

- exact chain ID
- block number/hash
- canonical market / pool identity
- transaction hash(es)
- source timestamp
- indexed timestamp
- source/provider
- measured values and units
- baseline/window
- calculation result
- freshness
- coverage/completeness state
- agent definition/run/signal/suggestion IDs
- notification/outbox/delivery evidence

Do not substitute:
- mocked values
- hard-coded fixtures
- screenshots without source identity
- status 200
- existence of rows
- existence of schemas

for real-data proof.

## 7. Validation Classification

Every test result must be labeled as exactly one of:

### LIVE
Executed against the named deployed environment using real current source data.

### HISTORICAL REPLAY
Executed against real historical chain/source data replayed in a controlled environment.

### FIXTURE
Executed against synthetic/test data created specifically for the test.

### STATIC / CODE REVIEW
Validated from code, schema, types, or configuration only.

Do not merge these categories into a single PASS.

Use this table:

| Test | Classification | Environment | Data used | Result | Evidence |
|---|---|---|---|---|---|
| Example | LIVE | AWS Preview | Robinhood Chain market X | PASS | block / tx / run ID |

## 8. Live-vs-Fixture Summary

Report counts:

- LIVE tests passed:
- LIVE tests failed:
- HISTORICAL REPLAY tests passed:
- HISTORICAL REPLAY tests failed:
- FIXTURE tests passed:
- FIXTURE tests failed:
- STATIC / CODE REVIEW checks passed:
- STATIC / CODE REVIEW checks failed:

State explicitly which acceptance claims are still supported only by fixtures/replay and therefore are **not live accepted**.

## 9. Coverage / Freshness Proof

If the task affects discovery, indexing, monitoring, Agents, or whole-chain claims, report:

- chain head:
- safe/finalized head:
- contiguous indexed head:
- lag in blocks:
- lag in seconds:
- earliest covered block:
- unresolved block gaps:
- detected protocol instances:
- supported protocol instances:
- unsupported / unknown protocol candidates:
- canonical market count:
- current markets:
- stale markets:
- unavailable markets:
- unsupported markets:
- latest complete sweep:
- sweep total:
- successful evaluations:
- stale:
- unavailable:
- unsupported:
- filtered:
- pending:

If the denominator is uncertified, say **UNKNOWN**. Do not calculate a misleading coverage percentage.

## 10. Safety / Regression Result

Explicitly state whether the change affected:

- PairFi V1
- Production
- main
- Launch
- Buy/Sell
- graduation
- Pair Builder
- Portfolio
- Privy/auth
- owner isolation
- chain identity
- database access boundaries
- service bearer exposure
- transaction execution

Record any regression tests performed.

## 11. Product Contract Questions

Answer all six:

1. Does this materially improve the trader experience defined in the Product Contract?
2. Which exact acceptance flow is now improved?
3. What part of that end-to-end flow is still missing?
4. Is this feature usable by a trader, or only technically implemented?
5. What real data proves it works?
6. What was tested LIVE, what used HISTORICAL REPLAY, what used FIXTURES, and what was STATIC / CODE REVIEW only?

## 12. Allowed Final Status

Choose exactly one:

- IMPLEMENTED
- VALIDATED WITH FIXTURES/REPLAY
- INTEGRATED
- LIVE ACCEPTED
- PHASE COMPLETE

Do not use `PHASE COMPLETE` unless every acceptance obligation declared in the phase is satisfied.

Do not use `LIVE ACCEPTED` if the critical path was validated only by fixtures, replay, static review, local DB checks, or API health checks.

## 13. Final Verdict

### Status
<one allowed status>

### Trader impact
<concise description>

### Remaining blockers
<explicit list, or NONE>

### Real-data evidence
<concise list>

### Validation split
- LIVE:
- HISTORICAL REPLAY:
- FIXTURE:
- STATIC / CODE REVIEW:

### North Star obligations still open
<explicit list>

---

## Mandatory instruction for Codex agents

At the end of every PairFi task, produce this report even if the implementation failed or is incomplete.

Never convert:
- code completion,
- unit-test success,
- HTTP 200,
- schema presence,
- service startup,
- deployment artifact creation

into a product-completion claim without the required trader flow and evidence.
