#!/usr/bin/env python3
"""Offline checks for the supplementary hybrid model.

Preserves accepted e3a3349 RPC figures. No network.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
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
    assert_eq(hybrid_model.HISTORY_BLOCKS, 144_786_121, "history span")
    assert_eq(hybrid_model.DASHBOARD_BLOCKS_PER_MONTH, 24_000_000, "dashboard month")
    assert_close(hybrid_model.DASHBOARD_BLOCKS_PER_DAY, 800_000, "dashboard day", 0.001)

    stay = hybrid_model.staylive_daily_breakdown(561_000, 10)
    assert_eq(stay["daily_cu"], 71_471_400, "accepted stay-live daily reconstruction")
    assert_eq(stay["month_cu"], 2_144_142_000, "accepted stay-live month reconstruction")
    stay200 = hybrid_model.staylive_daily_breakdown(561_000, 200)
    assert_eq(stay200["month_cu"], 1_280_763_000, "accepted 200-block stay-live month")

    assert_eq(hybrid_model.pinax_blocks_if_all(25), 14_285_714, "pinax free blocks")
    assert_eq(hybrid_model.pinax_blocks_if_all(200), 114_285_714, "pinax pro blocks")
    assert hybrid_model.GRAPH_SCALING_BLOCKS > hybrid_model.HISTORY_BLOCKS
    assert hybrid_model.pinax_blocks_if_all(200) < hybrid_model.HISTORY_BLOCKS

    graph_1k = hybrid_model.binding_graph_capacity(
        hybrid_model.GRAPH_FREE_BLOCKS, hybrid_model.GRAPH_FREE_EGRESS_BYTES, 1_000
    )
    assert graph_1k["binds_on"] == "egress"
    graph_200 = hybrid_model.binding_graph_capacity(
        hybrid_model.GRAPH_FREE_BLOCKS, hybrid_model.GRAPH_FREE_EGRESS_BYTES, 200
    )
    assert graph_200["binds_on"] == "processed-blocks"

    writer_headers = hybrid_model.verification_costs(16_830_000, 0.10)
    assert_eq(writer_headers["every_block_header_cu"], 336_600_000, "writer every-block headers")
    assert writer_headers["every_block_fits_alchemy_free"] is False
    assert writer_headers["sampled_fits_alchemy_free"] is False
    assert_eq(writer_headers["history_every_block_header_cu"], 2_895_722_420, "history every-block headers")
    scaling_4k = hybrid_model.binding_graph_capacity(
        hybrid_model.GRAPH_SCALING_BLOCKS, hybrid_model.GRAPH_SCALING_EGRESS_BYTES, 4_000
    )
    assert scaling_4k["binds_on"] == "egress"
    assert_eq(hybrid_model.pinax_mixed_block_cap(25, 1_000), 13_252_586, "pinax free mixed 1KB")
    assert hybrid_model.pinax_blocks_if_all(200) < hybrid_model.HISTORY_BLOCKS
    dash_headers = hybrid_model.verification_costs(24_000_000, 0.10)
    assert_eq(dash_headers["every_block_header_cu"], 480_000_000, "dashboard every-block headers")

    inputs = hybrid_model.load_inputs()
    assert inputs["agent5_providers"]["graph_scaling_independently_verified"] is False
    assert inputs["agent5_providers"]["pinax_pro_overage_semantics"] == "unknown"
    resolved = hybrid_model.resolved_agent4(inputs)
    assert resolved["processing_multiplier_source"] == "default assumption"

    report = hybrid_model.build_report()
    assert report["meta"]["accepted_rpc_baseline_commit"] == "e3a3349"
    assert report["meta"]["live_provider_requests"] is False
    assert report["credit_runway"]["credits_granted"] is False
    fifteen = next(row for row in report["credit_runway"]["rows"] if row["credits_usd"] == 15_000)
    assert_close(fifteen["current_10block_staylive_months"], 15.31, "15k current runway", 0.01)
    assert fifteen["covers_12_current_months"] is True
    five = next(row for row in report["credit_runway"]["rows"] if row["credits_usd"] == 5_000)
    assert five["covers_6_current_months"] is False

    free = next(row for row in report["free_first"] if row["scenario"] == "writer_561k")
    assert free["allocation"]["duplicate_ranges"] is False
    assert free["near_head_covered"] is False
    assert free["pinax_guaranteed"] is False
    assert_eq(free["pinax_free_mixed_cap"], 13_252_586, "pinax free mixed cap at default 1000 B")
    assert free["combined_mixed_blocks"] > 16_830_000
    assert free["combined_mixed_covers_near_head"] is True
    dash = next(row for row in report["free_first"] if row["scenario"] == "dashboard_24m")
    assert dash["combined_mixed_covers_near_head"] is False

    paid100 = next(row for row in report["paid_hybrid_budgets"] if row["budget_usd"] == 100)
    assert paid100["covers_history_and_near_head_same_month"] is False
    paid250 = next(row for row in report["paid_hybrid_budgets"] if row["budget_usd"] == 250)
    assert paid250["covers_history_and_near_head_same_month"] is True

    out = Path(__file__).resolve().parent / "hybrid-model-output.json"
    if out.exists():
        loaded = json.loads(out.read_text(encoding="utf-8"))
        assert loaded["meta"]["accepted_rpc_figures_preserved"]["live_catchup_cu"] == 859_427_280

    print("validate_hybrid: ok")


if __name__ == "__main__":
    main()
