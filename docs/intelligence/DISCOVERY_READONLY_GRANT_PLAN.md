# Discovery read-only grant plan (Evidence Engine)

Status: **proposal only**. Do not apply these grants automatically. Requires separate authorization.

## Context

- Local Discovery data for Phase 8A/8B lives in database **`pairfi`** (not `pairfi_discovery`).
- Evidence investigation rows stay in isolated **`pairfi_evidence_dev`** (`INTELLIGENCE_DATABASE_URL`).
- On Vercel (`VERCEL=1`), Evidence refuses both Discovery and investigation DB opens and returns 503.
- Local Discovery reads require `PAIRFI_INTELLIGENCE_DISCOVERY=readonly` and a SELECT-only role. Session forces `default_transaction_read_only=on`.
- Allowlisted Discovery DB pathnames: `/pairfi`, `/pairfi_discovery`, `/pairfi_discovery_fixture`.
- Refused Discovery roles: `pairfi`, `postgres`, `pairfi_discovery_owner`, `pairfi_discovery_ingest`, `pairfi_discovery_maintenance`.

## Tables the Evidence Engine SELECTs today

From `lib/intelligence/evidence/discovery-live.ts`:

| Table | Purpose |
|-------|---------|
| `"DiscoveredMarket"` | Market identity + quote/base asset ids |
| `"DiscoveredAsset"` | Decimals / symbols for base and quote |
| `"DiscoveryIndexerState"` | Checkpoint `lastBlock` / `updatedAt` |
| `"DiscoveryMetricCursor"` | Contiguous metric coverage `since` / `through` |
| `"DiscoveredSwap"` | Raw window swaps for proofs |
| `"DiscoveryMetricBucket"` | Metric aggregates |
| `"DiscoveredCandle"` | Chart observations |
| `"LiquiditySnapshot"` | Liquidity observations |
| `"DiscoveryHistoryGap"` | Recorded history gaps (zero ≠ coverage) |

Receipt / header proofs today use **public RPC** (`eth_getTransactionReceipt` / block headers), not `"DiscoverySwapReceipt"` or `"CanonicalBlock"` SQL.

## Minimum SELECT grants (reviewed proposal)

Assume role name `pairfi_evidence_ro` on database `pairfi` (adjust name after review):

```sql
-- PROPOSAL ONLY. Do not run without explicit authorization.
-- Connect as a privileged operator to database pairfi, then:

CREATE ROLE pairfi_evidence_ro LOGIN PASSWORD 'REDACTED_ROTATE_ME';
ALTER ROLE pairfi_evidence_ro SET default_transaction_read_only = on;

GRANT CONNECT ON DATABASE pairfi TO pairfi_evidence_ro;
GRANT USAGE ON SCHEMA public TO pairfi_evidence_ro;

GRANT SELECT ON TABLE
  "DiscoveredMarket",
  "DiscoveredAsset",
  "DiscoveryIndexerState",
  "DiscoveryMetricCursor",
  "DiscoveredSwap",
  "DiscoveryMetricBucket",
  "DiscoveredCandle",
  "LiquiditySnapshot",
  "DiscoveryHistoryGap"
TO pairfi_evidence_ro;
```

Do **not** grant: INSERT/UPDATE/DELETE, TRIGGER, TRUNCATE, CREATE, superuser, BYPASSRLS, or ownership.

## Phase 9A verification (local Colima `pairfi` only)

Checked the existing login `pairfi_evidence_read` without changing grants:

- Not a superuser. A real login has `transaction_read_only=on`.
- `SELECT` succeeds on every table the live reader queries: `DiscoveredMarket`, `DiscoveredAsset`, `DiscoveryIndexerState`, `DiscoveryMetricCursor`, `DiscoveredSwap`, `DiscoveryMetricBucket`, `DiscoveredCandle`, `LiquiditySnapshot`, `DiscoveryHistoryGap`.
- `INSERT` is denied.
- `SELECT` is denied on `DiscoveryCoverageSpan`, `DiscoverySwapReceipt`, `CanonicalBlock`, and `CanonicalRecovery`.

`lib/intelligence/evidence/discovery-live.ts` does not query those four tables. Receipt and header proofs use public RPC. No additional grant is required for the current reader, and none was applied.

If a later revision reads coverage spans or stored receipts from SQL, the minimum additional permission is:

```sql
-- NOT APPLIED. Requires separate approval.
GRANT SELECT ON TABLE
  "DiscoveryCoverageSpan",
  "DiscoverySwapReceipt",
  "CanonicalBlock",
  "CanonicalRecovery"
TO pairfi_evidence_read;
```

## Recommended additive grants (Phase 8A alignment; optional)

If a future Evidence revision reads DB-backed receipts or canonical headers instead of RPC-only proofs, add SELECT only after product approval:

```sql
-- OPTIONAL / FUTURE — not required by the current Evidence Engine SQL.
GRANT SELECT ON TABLE
  "DiscoverySwapReceipt",
  "CanonicalBlock",
  "CanonicalRecovery"
TO pairfi_evidence_ro;
```

Current role gaps called out in integration prep (candles/swaps/gaps/cursors already readable; coverage-span and receipt tables not granted) map to the optional set above. Contiguous coverage for the live engine is expressed via `"DiscoveryMetricCursor"` + `"DiscoveryHistoryGap"`, not a separate coverage-span table in the reconciled schema.

## Explicit non-goals

- No grants on PairFi native trading tables beyond what Evidence already needs (none today).
- No write path into Discovery.
- No production or remote host access (Evidence URL hostname must be `127.0.0.1` / `localhost`).
- No change to Colima `pairfi` grants from this worktree.
