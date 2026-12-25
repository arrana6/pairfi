# DEXOMO infrastructure capacity, cost, and coverage v1

Offline assessment dated **2026-12-25**. Baseline `6ae758d` on branch `feat/dexomo-infra-capacity-cost`.

This note does not authorize live RPC, provider probes, streams, pipelines, production database access, writer start, quota-policy changes, paid upgrades, push, or deployment.

## Snapshot dating

| Snapshot | Date | Value | Current live head? |
| --- | --- | --- | --- |
| Production cursor inventory | 2026-12-23 | finalized `144795056`, confirmed `144795048` | No. Not re-observed on 2026-12-25. |
| Catch-up recalculation | 2026-12-23 | same heads; live catch-up `859,427,280` CU | No. |
| Provider feasibility | 2026-12-24 | documented free allocations | Docs only. |
| Owner inventory / this assessment | 2026-12-25 | uses the 2026-12-23 heads | Analysis date only. |
| Obsolete fixture head | recorded earlier | `122049283` | Must not be used as current. |
| Obsolete V2 pair count | 2026-09-22 | `44,783` | Current catalog is `498`. |

Two days of modeled chain growth after the inventory, at `561,000` blocks/day, is `1,122,000` blocks. That figure is a sensitivity, not an observed 2026-12-25 head.

## Deliverables

| File | Purpose |
| --- | --- |
| `docs/infra-capacity/workload-cost-model-v1.md` | Ten workloads, evidence classes, sensitivities |
| `docs/infra-capacity/provider-capacity-comparison-v1.md` | Unit-separated provider capacity |
| `docs/infra-capacity/free-first-allocation-v1.md` | Plan B $0 allocation and degraded mode |
| `docs/infra-capacity/backfill-duration-cost-v1.md` | Historical backfill duration and cost |
| `docs/infra-capacity/monthly-operating-cost-v1.md` | Sustainable monthly scenarios |
| `docs/infra-capacity/alchemy-credit-runway-v1.md` | Plan A credit runway |
| `docs/infra-capacity/bottlenecks-optimizations-v1.md` | Bottlenecks and optimizations |
| `docs/infra-capacity/alchemy-meeting-brief-v2.md` | Technical-commercial meeting brief |
| `docs/infra-capacity/plan-c-self-hosted-v1.md` | Deferred self-hosted requirements |
| `docs/infra-capacity/agent-1-integration-v1.md` | Recommendations for Agent 1 |
| `docs/infra-capacity/numerical-review-v1.md` | Independent numerical review |
| `analysis/infra-capacity/model.py` | Reproducible model |
| `analysis/infra-capacity/validate_model.py` | Offline numerical checks |
| `analysis/infra-capacity/model-output.json` | Last model output |
| `docs/infra-capacity/hybrid-strategy-v2.md` | Supplementary hybrid capacity and cost |
| `docs/infra-capacity/canonical-verification-cost-v2.md` | Verification cost drivers and safe optimizations |
| `docs/infra-capacity/alchemy-credit-runway-v2.md` | `$5K` / `$10K` / `$15K` runway, current and optimized |
| `docs/infra-capacity/alchemy-meeting-brief-v3.md` | Meeting brief with optimized scenarios |
| `docs/infra-capacity/numerical-review-v2.md` | Independent review of the supplementary model |
| `analysis/infra-capacity/hybrid_model.py` | Hybrid model; preserves `e3a3349` RPC figures |
| `analysis/infra-capacity/sensitivity-inputs.json` | Agent 4 / Agent 5 finding slots |
| `analysis/infra-capacity/validate_hybrid.py` | Offline hybrid checks |
| `analysis/infra-capacity/hybrid-model-output.json` | Last hybrid model output |

Reproduce the accepted RPC baseline:

```bash
python3 analysis/infra-capacity/model.py
python3 analysis/infra-capacity/validate_model.py
```

Reproduce the supplementary hybrid model:

```bash
python3 analysis/infra-capacity/hybrid_model.py
python3 analysis/infra-capacity/validate_hybrid.py
```

## Headline findings

- Alchemy Free cannot finish the dated live V2/V4 catch-up (`859,427,280` CU vs `30,000,000` CU/month) and cannot stay live (`827.22` CU/s vs `300` CU/s).
- Units are not interchangeable. CU, RU, requests, processed blocks, egress, and USD stay separate.
- Unverified dRPC, Validation Cloud, Pinax, QuickNode, and Goldsky capacity is excluded from guaranteed coverage.
- Hypothetical `$5,000` Alchemy credits do not fund six months of current 10-block stay-live PAYG (`~$980`/month). Hypothetical `$10,000` credits fund about `10.2` stay-live months, not a full year.
- `$50`–`$500`/month Alchemy PAYG does not cover current 10-block stay-live. Range lift without overhead reduction still leaves stay-live near `494` CU/s, because near-head windows remain 200 blocks.
- Zero paid spending can support development, offline validation, and incomplete historical slices. It cannot honestly claim complete market coverage.
- Canonical integrity and trading eligibility are not relaxed to reduce cost.
- Existing engineering ledger and activation sequence are preserved. Priority changes require owner discussion.

## Ledger

The production sequence in `docs/discovery/discovery-provider-independence-ledger-v1.md` is unchanged: flags false, writer unstarted, trading RPC isolated, later approvals remain separate.

DISCUSSION REQUIRED, not adopted:

1. Whether free-first historical slices should prefer filtered Substreams after a later stream approval, or wait for paid RPC range.
2. Whether Validation Cloud, Chainstack, or dRPC should be probed next. They remain excluded from guaranteed coverage until then.
3. Sampled versus every-block hybrid header verification. Sample rate is unchosen.
4. Whether pre-`121266000` catalog backfill is a product requirement.
5. Whether near-head pause should record explicit coverage gaps.
6. Whether adaptive ranges and 3× reconcile should be revisited after a paid range probe. Weakening reconcile to save CU is out of scope.
7. Plan C remains deferred until funding and separate approval.
8. Live catch-up, stay-live, or historical jobs on Free/starter plans exceed current Free capacity.
9. Documented dRPC / Validation Cloud 50M CU must not be treated as additive guaranteed coverage before probes.
10. Chain-rate model: writer notes use 561,000 blocks/day; the feasibility note uses ~24M blocks/month. This assessment uses 561,000 / 16,830,000 pending owner confirmation.
