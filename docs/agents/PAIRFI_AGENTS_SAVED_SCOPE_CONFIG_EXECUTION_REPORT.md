# PAIRFI AGENTS — SAVED SCOPE / CONFIG EXECUTION REPORT

Branch: `candidate/agents-saved-scope-execution`  
Mode: local / offline only  
Remote Agents / Discovery / Native: not contacted  
Push: no  
Deploy: no

## Defect

Saved chain / venue / pool / asset / window scope was stored for display and
was not applied to strategy observation queries.

During compilation, these filters were also dropped:

- minimum age
- pairAvailability
- pairFiMarket
- confidenceThreshold

Unsupported configuration could be saved and then ignored at execution time.

## Fix

Typed execution fields now flow:

`definition → compilation → observation query → evidence → score → suggestion/proposal`

### Carry path

| Field | Stored | Compiled | Observation query | Applied |
| --- | --- | --- | --- | --- |
| chainId / venueId / poolId / asset | attached market line | `compiled.scope` | query identity | match + provider load |
| window | attached market line | `compiled.scope.window` | `query.window` | intelligence / wallet window |
| min / max age | `strategyConfig.ageRange` | `minAgeHours` / `maxAgeHours` | yes | yes |
| min liquidity / volume / growth | strategy config | compiled thresholds | yes | yes |
| asset category | strategy config | `assetCategory` + asset types | yes | yes |
| accumulation | strategy config | `requireWalletAccumulation` | yes | yes |
| pairAvailability | strategy config | compiled | yes | paired / unpaired |
| pairFiMarket | strategy config | compiled | yes | exists / missing |
| confidenceThreshold | strategy config | compiled | carried | suggestion gate |

### Fail closed

`executionConfigIssues` rejects combinations that execution cannot honor, including:

- stablecoin category
- new launch without max age
- unpaired + PairFi market exists
- holder growth on a non-24h window
- wallet accumulation on 5m / 15m windows
- unparseable attached market lines

Validation runs at create/update (`placeholderStrategyCompiler`) and again when
compiling a product definition into an executable strategy.

Attached-market text is stripped before phrase compilation so pool/venue ids do
not accidentally select `POOL` asset types or signals.

## Proof

Offline script: `npm run validate:agents-saved-scope`

Critical regression:

1. Create scoped Momentum Watch for Market A.
2. Inject Market B with a much higher score.
3. Scoped run returns only Market A.
4. Unscoped run returns both, with Market B scoring higher.

Also covered:

- different scopes produce different observation queries
- 1h vs 24h window selection in the observation provider
- minimum age, pair availability, PairFi market, confidence threshold
- unsupported config rejected instead of silently ignored

Supporting offline suites that still pass after the change:

- `validate:agents-strategy`
- `validate:agent-definitions`
- `validate:agents-runtime`
- `validate:agent-self-pairs` (via tsx)
- `validate:terminal-intelligence`

## Finish

MARKET SCOPE EXECUTABLE: PASS  
WINDOW EXECUTABLE: PASS  
MINIMUM AGE HONORED: PASS  
PAIR AVAILABILITY HONORED: PASS  
PAIRFI MARKET CONTROL HONORED: PASS  
CONFIDENCE THRESHOLD HONORED: PASS  
UNSUPPORTED CONFIG FAILS CLOSED: YES  
SCOPED-HIGHER-SCORE REGRESSION: PASS  
REMOTE CONTACT: NONE  
PUSHED: NO  
DEPLOYED: NO

STOP.
