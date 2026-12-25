#!/usr/bin/env python3
"""Offline checks for the DEXOMO infrastructure capacity model.

No network, no database, no provider credentials.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import model  # noqa: E402


def assert_eq(actual, expected, label: str) -> None:
    if actual != expected:
        raise AssertionError(f"{label}: {actual!r} != {expected!r}")


def assert_close(actual: float, expected: float, label: str, tol: float = 0.02) -> None:
    if abs(actual - expected) > tol:
        raise AssertionError(f"{label}: {actual!r} != {expected!r} (tol {tol})")


def main() -> None:
    assert_eq(model.CONFIRMED_HEAD, 144_795_048, "confirmed head")
    assert_eq(model.V2_RESUME, 122_046_229, "v2 resume")
    assert_eq(model.V4_RESUME, 121_787_228, "v4 resume")
    assert_eq(model.CONFIRMED_HEAD - model.V2_RESUME + 1, 22_748_820, "v2 span")
    assert_eq(model.CONFIRMED_HEAD - model.V4_RESUME + 1, 23_007_821, "v4 span")
    assert_eq(model.CURRENT_V2_PAIRS, 498, "current v2 pairs")
    assert model.OBSOLETE_HEAD != model.FINALIZED_HEAD

    recon = model.reconstruct_accepted_catchup()
    assert_eq(recon["v2_cu"], 427_274_020, "reconstructed v2 cu")
    assert_eq(recon["v2"]["getlogs"], 6_854_760, "v2 getlogs")
    assert_eq(recon["v2"]["header_reads"], 756_426, "v2 headers")
    assert_eq(recon["v4"]["header_reads"], 765_006, "v4 headers")
    assert abs(recon["combined_cu"] - model.ACCEPTED_LIVE_CATCHUP_CU) <= 120, "catch-up reconstruction within 120 CU"
    assert_eq(model.ACCEPTED_V2_CATCHUP_CU + model.ACCEPTED_V4_CATCHUP_CU, model.ACCEPTED_LIVE_CATCHUP_CU, "accepted sum")

    paid = model.range_scenario(2000)
    assert abs(paid["cu"] - model.ACCEPTED_PAID_2000_CATCHUP_CU) <= 20, "2000-block reconstruction within 20 CU"
    assert paid["cu"] > model.ALCHEMY_FREE_CU_MONTH

    stay = model.staylive_models()
    assert_close(stay["getlogs_only_10block_cu_s"], 350.625, "stay-live getLogs CU/s", 0.0001)
    assert_eq(stay["full_staylive_10block_cu_month"], 2_144_142_000, "stay-live month CU")
    assert_close(stay["reconciled_paid_200_full_staylive_cu_s"], 494.12, "paid 200 stay-live", 0.02)
    assert_close(stay["range_scaled"]["2000"]["full_staylive_cu_s_if_overhead_unchanged"], 494.12, "2000 cap stay-live still 200-block windows", 0.02)
    assert stay["range_scaled"]["2000"]["staylive_page_blocks"] == 200
    assert stay["every_block_header_cu_month"] == 16_830_000 * 20
    assert stay["fits_alchemy_free_300_cu_s"] is False

    hours = model.ACCEPTED_LIVE_CATCHUP_CU / 300 / 3600
    assert_close(hours, 795.77, "free catch-up hours", 0.01)
    assert_close(model.ACCEPTED_LIVE_CATCHUP_CU / model.ALCHEMY_FREE_CU_MONTH, 28.647576, "free months", 0.001)

    payg = model.payg_usd(2_144_142_000)
    assert_close(payg, 979.86, "stay-live PAYG", 0.01)
    assert_close(model.payg_faq_usd(2_144_142_000), 1125.67, "stay-live FAQ", 0.01)
    assert_close(model.payg_usd(859_427_280), 401.74, "catch-up PAYG", 0.01)
    assert_close(model.payg_usd(36_489_160), 18.24, "2000-block PAYG", 0.01)

    providers = model.provider_native_coverage()
    assert providers["drpc_free"]["guaranteed"] is False
    assert providers["validation_cloud_free"]["guaranteed"] is False
    assert providers["quicknode"]["guaranteed"] is False
    assert providers["goldsky"]["guaranteed"] is False
    assert_eq(providers["alchemy_free"]["getlogs_if_all_cu_spent_on_getlogs"], 500_000, "alchemy free getlogs")
    assert_close(providers["graph_free"]["days_of_chain_at_561k"], 12.48, "graph days at 561k", 0.01)
    assert_close(providers["graph_free"]["days_if_0_1s_blocks"], 8.10, "graph days at 0.1s", 0.01)
    pinax_blocks = providers["pinax_free"]["blocks_if_all_usd_on_processing_egress_ignored"]
    assert_eq(pinax_blocks, 14_285_714, "pinax blocks")

    runway = model.alchemy_runway()
    assert runway["credits_granted"] is False
    five_k_six = next(row for row in runway["credit_scenarios"] if row["credits_usd"] == 5000 and row["support_months"] == 6)
    ten_k_twelve = next(row for row in runway["credit_scenarios"] if row["credits_usd"] == 10000 and row["support_months"] == 12)
    assert five_k_six["covers_10block_staylive_payg"] is False
    assert ten_k_twelve["covers_10block_staylive_payg"] is False
    assert_close(runway["six_month_staylive_payg_usd"], 5879.18, "6 month stay-live", 0.05)
    assert_close(runway["twelve_month_staylive_payg_usd"], 11758.37, "12 month stay-live", 0.05)

    paid_exp = model.paid_expansion()
    for row in paid_exp["rows"]:
        assert row["alchemy_covers_10block_staylive"] is False
        assert row["graph_scaling_price"].startswith("unknown")
    assert paid_exp["first_paid_upgrade_if_funding"]["purchases_authorized"] is False

    replay = model.v2_trade_replay_worst_case()
    accepted = replay["obsolete_44783_pair_free_10block_live_gap"]
    # Recalculation note: ceil(144786121/10) was factory-start; live gap used 22,748,820.
    # Keep the accepted CU as the cited worst-case label; current 498-pair case must be smaller.
    assert accepted["accepted_cu"] == 458_616_211_200
    assert replay["current_498_pair_free_10block_live_gap"]["cu"] < accepted["accepted_cu"]

    liquidity = model.liquidity_and_metrics()
    assert_eq(liquidity["one_shot_catalog_eth_call_cu"], 41_680, "one-call liquidity lower bound")
    assert_eq(
        liquidity["catalog_snapshot_v2_reserves_v4_slot0_liquidity_cu"],
        73_400,
        "V2 reserves plus V4 slot0 and liquidity",
    )

    catalog = model.catalog_worst_case()
    v2_free = next(row for row in catalog["rows"] if row["venue"] == "v2" and row["cap"] == 10)
    assert_eq(v2_free["cu"], 2_606_150_340, "v2 catalog worst-case free CU")
    v2_wide = next(row for row in catalog["rows"] if row["venue"] == "v2" and row["cap"] == 500_000)
    assert_eq(v2_wide["cu"], 52_200, "v2 catalog 500k window CU")

    growth = model.growth_sensitivity()
    assert growth["accepted_snapshot_unchanged"]["live_catchup_cu"] == 859_427_280
    assert growth["label"].startswith("MODEL GROWTH")
    assert growth["sensitivity_10block_cu"] > 859_427_280

    report = model.build_report()
    assert report["meta"]["head_is_current_live_observation"] is False
    assert report["meta"]["live_provider_requests"] is False
    assert report["zero_paid_coverage"]["can_finish_live_catchup_on_alchemy_free"] is False
    ids = [row["id"] for row in report["workloads"]]
    assert ids == list(range(1, 11))
    v3 = next(row for row in report["workloads"] if row["id"] == 5)
    assert "not estimated" in v3["v3_cost"]

    # Units must remain separated in provider coverage.
    units = {
        providers["alchemy_free"]["unit"],
        providers["chainstack_free"]["unit"],
        providers["graph_free"]["unit"],
        providers["pinax_free"]["unit"],
    }
    assert units == {"compute-units", "request-units", "processed-blocks", "usd-shared"}

    out = Path(__file__).resolve().parent / "model-output.json"
    if out.exists():
        loaded = json.loads(out.read_text(encoding="utf-8"))
        assert loaded["meta"]["baseline"] == "6ae758d"

    print("validate_model: ok")


if __name__ == "__main__":
    main()
