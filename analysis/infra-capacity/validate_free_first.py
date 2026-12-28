#!/usr/bin/env python3
"""Offline checks for the no-credit free-first model.

Preserves accepted e3a3349 RPC figures and 1a096d1 hybrid figures. No network.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import free_first_model  # noqa: E402
import hybrid_model  # noqa: E402
import model  # noqa: E402


def assert_eq(actual, expected, label: str) -> None:
    if actual != expected:
        raise AssertionError(f"{label}: {actual!r} != {expected!r}")


def assert_close(actual: float, expected: float, label: str, tol: float = 0.02) -> None:
    if abs(actual - expected) > tol:
        raise AssertionError(f"{label}: {actual!r} != {expected!r} (tol {tol})")


def main() -> None:
    assert_eq(model.ACCEPTED_LIVE_CATCHUP_CU, 859_427_280, "accepted catch-up preserved")
    assert_eq(model.ACCEPTED_STAYLIVE_FULL_CU_MONTH, 2_144_142_000, "accepted stay-live preserved")
    assert_eq(hybrid_model.HISTORY_BLOCKS, 144_786_121, "history span preserved")
    assert_eq(hybrid_model.GRAPH_SCALING_BLOCKS, 155_000_000, "hybrid scaling blocks preserved")
    assert_eq(hybrid_model.pinax_mixed_block_cap(25, 1_000), 13_252_586, "hybrid pinax mixed preserved")

    stay = hybrid_model.staylive_daily_breakdown(561_000, 10)
    assert_eq(stay["daily_cu"], 71_471_400, "accepted stay-live daily reconstruction")
    assert_eq(stay["month_cu"], 2_144_142_000, "accepted stay-live month reconstruction")

    graph_1k = hybrid_model.binding_graph_capacity(
        hybrid_model.GRAPH_FREE_BLOCKS, hybrid_model.GRAPH_FREE_EGRESS_BYTES, 1_000
    )
    combined = graph_1k["binding_blocks"] + hybrid_model.pinax_mixed_block_cap(25, 1_000)
    assert_close(combined, 18_621_295.12, "hybrid mixed 1KB combined", 0.01)

    inputs = free_first_model.load_inputs()
    assert inputs["alchemy"]["startup_credits_granted"] is False
    assert inputs["alchemy"]["partnership_support"] is False
    assert inputs["agent4_substreams"]["live_verified"] is False
    assert inputs["agent5_providers"]["quicknode_enabled"] is False
    assert inputs["self_host"]["monthly_cost_usd"] is None

    hybrid_inputs = hybrid_model.load_inputs()
    assert hybrid_inputs["analysis_date"] == "2026-12-25"
    assert hybrid_inputs["agent4_substreams"]["processing_multiplier"] is None

    report = free_first_model.build_report()
    assert report["meta"]["accepted_rpc_baseline_commit"] == "e3a3349"
    assert report["meta"]["accepted_hybrid_baseline_commit"] == "1a096d1"
    assert report["meta"]["live_provider_requests"] is False
    assert report["meta"]["alchemy_credits_assumed"] is False
    assert report["meta"]["head_is_current_live_observation"] is False
    assert_eq(report["meta"]["modeled_growth_sensitivity_not_a_live_head"]["writer_blocks"], 2_805_000, "5-day writer growth")

    writer = report["coverage_gap"]["writer_561k"]
    assert writer["graph_free_guaranteed"] is False
    assert writer["documented_graph_free_near_head_gap_if_history_first"] == 16_830_000
    assert_close(writer["documented_graph_free_history_capacity_one_month"], 5_368_709.12, "graph free 1KB bind", 0.01)
    assert writer["theoretical_combined_covers_near_head"] is True
    dash = report["coverage_gap"]["dashboard_24m"]
    assert dash["theoretical_combined_covers_near_head"] is False
    assert_eq(writer["every_block_header_cu"], 336_600_000, "writer every-block headers")
    assert_eq(writer["alchemy_free_header_reads"], 1_500_000, "alchemy free header reads")

    spend = report["minimum_spend"]
    assert spend["guaranteed_zero_paid_complete"] is False
    assert_eq(spend["documented_extraction_cheapest_monthly_usd"], 49.0, "cheapest monthly extraction")
    assert_eq(spend["documented_extraction_one_month_history_usd"], 100.0, "one-month history extraction")
    assert_eq(spend["documented_extraction_sequenced_usd"], 100.0, "sequenced extraction")
    assert_eq(spend["documented_extraction_simultaneous_without_overage_usd"], 149.0, "simultaneous extraction")
    assert_eq(spend["history_every_block_header_cu"], 2_895_722_420, "history every-block headers")
    assert_close(spend["history_every_block_header_payg_free_offset_usd"], 1304.58, "history header PAYG free offset", 0.01)
    assert_close(spend["history_month_scaling_plus_every_block_headers_usd"], 1404.58, "history month canonical", 0.01)
    assert spend["pinax_pro_two_mixed_months_cover_history"] is True
    assert_close(spend["verification_every_block_payg_usd"], 166.47, "header PAYG", 0.01)
    assert_close(spend["verification_every_block_payg_free_offset_usd"], 152.97, "header PAYG free offset", 0.01)
    assert_close(spend["canonical_complete_sequenced_tip_month_usd"], 252.97, "canonical sequenced", 0.01)
    assert_close(spend["canonical_complete_simultaneous_usd"], 301.97, "canonical simultaneous", 0.01)
    assert_close(spend["optional_alchemy_rpc_only_staylive_usd"], 979.86, "optional PAYG stay-live", 0.01)
    overage = spend["documented_extraction_simultaneous_with_scaling_overage_writer"]
    assert_close(overage["extra_processed_blocks"], 6_616_121, "writer same-month overage blocks", 0.1)
    assert_close(overage["block_overage_usd"], 19.8484, "writer block overage usd", 0.01)
    assert_eq(overage["egress_overage_usd"], 0.0, "1KB same-month egress fits 500 GiB")

    assert report["self_host_break_even"]["self_host_monthly_cost_usd"] is None
    assert report["self_host_break_even"]["inequalities"]["versus_pinax_pro_extraction"].startswith("S < 49")
    assert "1304.58" in report["self_host_break_even"]["inequalities"]["versus_history_headers"]
    assert report["guaranteed_free"]["graph_free_guaranteed"] is False
    assert report["guaranteed_free"]["chainstack_guaranteed"] is False
    assert report["recommendation"]["activation_sequence_changed"] is False
    assert report["optional_alchemy_payg_comparison"]["credits_usd"] == 0

    alchemy = next(row for row in report["provider_evaluation"] if row["provider"] == "Alchemy")
    assert alchemy["guaranteed_for_coverage"] is True
    pinax = next(row for row in report["provider_evaluation"] if row["provider"] == "Pinax")
    assert pinax["guaranteed_for_coverage"] is False
    drpc = next(row for row in report["provider_evaluation"] if row["provider"] == "dRPC")
    assert drpc["guaranteed_for_coverage"] is False

    out = Path(__file__).resolve().parent / "free-first-model-output.json"
    if out.exists():
        loaded = json.loads(out.read_text(encoding="utf-8"))
        assert loaded["meta"]["accepted_rpc_figures_preserved"]["live_catchup_cu"] == 859_427_280
        assert loaded["meta"]["alchemy_credits_assumed"] is False

    print("validate_free_first: ok")


if __name__ == "__main__":
    main()
