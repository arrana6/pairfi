#!/usr/bin/env python3
"""No-credit free-first operating model.

Preserves accepted RPC baseline e3a3349 and hybrid baseline 1a096d1.
Does not rebuild catch-up, stay-live, or hybrid figures. No sockets,
provider calls, or database access.

Units stay native. CU, RU, processed blocks, egress bytes, and USD are
never added.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import hybrid_model as hybrid
import model

ANALYSIS_DATE = "2026-12-28"
ACCEPTED_RPC_BASELINE = "e3a3349"
ACCEPTED_HYBRID_BASELINE = "1a096d1"
DAYS_AFTER_INVENTORY = 5
GIB = hybrid.GIB
TIB = hybrid.TIB

GRAPH_SCALING_OVERAGE_USD_PER_M_BLOCKS = 3.0
GRAPH_SCALING_OVERAGE_USD_PER_TIB = 175.0

INPUTS_PATH = Path(__file__).resolve().parent / "sensitivity-inputs-v3.json"


def load_inputs() -> dict[str, Any]:
    return json.loads(INPUTS_PATH.read_text(encoding="utf-8"))


def graph_scaling_overage_usd(processed_blocks: float, egress_bytes: float) -> dict[str, float]:
    extra_blocks = max(0.0, processed_blocks - hybrid.GRAPH_SCALING_BLOCKS)
    extra_egress = max(0.0, egress_bytes - hybrid.GRAPH_SCALING_EGRESS_BYTES)
    block_usd = extra_blocks / 1_000_000 * GRAPH_SCALING_OVERAGE_USD_PER_M_BLOCKS
    egress_usd = extra_egress / TIB * GRAPH_SCALING_OVERAGE_USD_PER_TIB
    return {
        "extra_processed_blocks": extra_blocks,
        "extra_egress_bytes": extra_egress,
        "block_overage_usd": round(block_usd, 4),
        "egress_overage_usd": round(egress_usd, 4),
        "total_overage_usd": round(block_usd + egress_usd, 4),
        "cash_usd_if_base_plan": round(hybrid.GRAPH_SCALING_USD + block_usd + egress_usd, 4),
    }


def guaranteed_free_capacity(bytes_per_block: int) -> dict[str, Any]:
    graph = hybrid.binding_graph_capacity(
        hybrid.GRAPH_FREE_BLOCKS, hybrid.GRAPH_FREE_EGRESS_BYTES, bytes_per_block
    )
    return {
        "alchemy_free_cu": model.ALCHEMY_FREE_CU_MONTH,
        "alchemy_free_header_reads": model.ALCHEMY_FREE_CU_MONTH // model.HEADER_CU,
        "alchemy_free_live_verified": True,
        "graph_free": graph,
        "graph_free_guaranteed": False,
        "graph_free_status": "documented quota; stream unverified",
        "chainstack_free_ru": 3_000_000,
        "chainstack_guaranteed": False,
        "chainstack_status": "limited documented RU; extra usage disabled; confirmation pending",
        "pinax_counted": False,
        "drpc_counted": False,
        "validation_cloud_counted": False,
        "quicknode_counted": False,
        "goldsky_counted": False,
        "label": "Live-verified free capacity is Alchemy Free RPC. Graph Free is a documented quota used only as a planning bind. Unverified allowances excluded.",
    }


def theoretical_free_capacity(bytes_per_block: int) -> dict[str, Any]:
    graph = hybrid.binding_graph_capacity(
        hybrid.GRAPH_FREE_BLOCKS, hybrid.GRAPH_FREE_EGRESS_BYTES, bytes_per_block
    )
    pinax_mixed = hybrid.pinax_mixed_block_cap(hybrid.PINAX_FREE_USD, bytes_per_block)
    combined = graph["binding_blocks"] + pinax_mixed
    return {
        "graph_free_binding_blocks": graph["binding_blocks"],
        "pinax_free_mixed_blocks": pinax_mixed,
        "combined_mixed_blocks": combined,
        "pinax_guaranteed": False,
        "label": "theoretical; Pinax live unverified",
    }


def coverage_gap(scenario_blocks: int, bytes_per_block: int) -> dict[str, Any]:
    guaranteed = guaranteed_free_capacity(bytes_per_block)
    theoretical = theoretical_free_capacity(bytes_per_block)
    graph_bind = guaranteed["graph_free"]["binding_blocks"]
    history = hybrid.HISTORY_BLOCKS
    return {
        "scenario_near_head_blocks": scenario_blocks,
        "bytes_per_block": bytes_per_block,
        "history_blocks": history,
        "documented_graph_free_history_capacity_one_month": graph_bind,
        "documented_graph_free_history_gap_one_month": max(0.0, history - graph_bind),
        "documented_graph_free_history_months_at_binding": history / graph_bind,
        "documented_graph_free_near_head_if_history_first": 0.0,
        "documented_graph_free_near_head_gap_if_history_first": float(scenario_blocks),
        "documented_graph_free_near_head_if_tip_first": min(graph_bind, scenario_blocks),
        "documented_graph_free_near_head_gap_if_tip_first": max(0.0, scenario_blocks - graph_bind),
        "graph_free_guaranteed": False,
        "graph_free_gap_label": "documented Graph Free bind; stream unverified; not guaranteed capacity",
        "theoretical_combined_mixed_blocks": theoretical["combined_mixed_blocks"],
        "theoretical_combined_covers_near_head": theoretical["combined_mixed_blocks"] >= scenario_blocks,
        "theoretical_history_gap_one_month": max(0.0, history - theoretical["combined_mixed_blocks"]),
        "every_block_header_cu": scenario_blocks * model.HEADER_CU,
        "alchemy_free_header_reads": guaranteed["alchemy_free_header_reads"],
        "every_block_header_gap_cu": max(0, scenario_blocks * model.HEADER_CU - model.ALCHEMY_FREE_CU_MONTH),
        "alchemy_free_header_share": guaranteed["alchemy_free_header_reads"] / scenario_blocks,
    }


def zero_paid_workloads() -> dict[str, Any]:
    return {
        "can_run_at_zero_paid": [
            "offline engineering and fixture validation",
            "incomplete historical slices within documented Graph Free quota after later stream approval",
            "sparse Alchemy Free verification within 30M CU/month and 300 CU/s",
            "explicit incomplete coverage and gap accounting",
            "development and disposable staging proofs",
        ],
        "cannot_run_at_zero_paid": [
            "complete protocol history in one month",
            "continuous near-head coverage at 16.83M or 24M blocks/month",
            "dated live V2/V4 catch-up of 859,427,280 CU",
            "current 10-block stay-live at 827.22 CU/s",
            "every-block header verification",
            "complete V2/V3/V4 market coverage",
        ],
        "unverified_excluded": [
            "Pinax Free",
            "dRPC Free",
            "Validation Cloud Free",
            "QuickNode",
            "Goldsky",
        ],
    }


def minimum_spend() -> dict[str, Any]:
    writer_headers = hybrid.verification_costs(hybrid.WRITER_BLOCKS_PER_MONTH, 0.10)
    dash_headers = hybrid.verification_costs(hybrid.DASHBOARD_BLOCKS_PER_MONTH, 0.10)
    headers_full = writer_headers["every_block_header_payg_usd"]
    headers_offset = round(model.payg_usd(writer_headers["every_block_header_cu"] - model.ALCHEMY_FREE_CU_MONTH), 2)
    dash_headers_full = dash_headers["every_block_header_payg_usd"]
    dash_headers_offset = round(model.payg_usd(dash_headers["every_block_header_cu"] - model.ALCHEMY_FREE_CU_MONTH), 2)
    writer_same_month = hybrid.HISTORY_BLOCKS + hybrid.WRITER_BLOCKS_PER_MONTH
    dash_same_month = hybrid.HISTORY_BLOCKS + hybrid.DASHBOARD_BLOCKS_PER_MONTH
    writer_overage = graph_scaling_overage_usd(writer_same_month, writer_same_month * 1000)
    dash_overage = graph_scaling_overage_usd(dash_same_month, dash_same_month * 1000)
    staylive = round(model.payg_usd(model.ACCEPTED_STAYLIVE_FULL_CU_MONTH), 2)
    catalog_worst = round(model.payg_usd(2_606_150_340), 2)
    history_header_cu = hybrid.HISTORY_BLOCKS * model.HEADER_CU
    history_headers_full = round(model.payg_usd(history_header_cu), 2)
    history_headers_offset = round(model.payg_usd(history_header_cu - model.ALCHEMY_FREE_CU_MONTH), 2)
    pinax_pro_mixed = hybrid.pinax_mixed_block_cap(hybrid.PINAX_PRO_INCLUDED_USD, 1000)
    return {
        "guaranteed_zero_paid_complete": False,
        "documented_extraction_cheapest_monthly_usd": hybrid.PINAX_PRO_USD,
        "documented_extraction_cheapest_monthly_note": "Pinax Pro $49 if later verified. History needs two mixed months at 1,000 B/block. Live unverified. Overage unknown.",
        "documented_extraction_one_month_history_usd": hybrid.GRAPH_SCALING_USD,
        "documented_extraction_sequenced_usd": hybrid.GRAPH_SCALING_USD,
        "documented_extraction_sequenced_note": "Graph Scaling $100 if dashboard/Agent 4 terms later verify. Dedicated history month, then tip months. Pinax Pro $49 cannot finish history in one month.",
        "documented_extraction_simultaneous_without_overage_usd": hybrid.GRAPH_SCALING_USD + hybrid.PINAX_PRO_USD,
        "documented_extraction_simultaneous_without_overage_note": "Scaling 155M < 144.8M + 16.83M. Scaling + Pinax Pro $149 if both later verify.",
        "documented_extraction_simultaneous_with_scaling_overage_writer": writer_overage,
        "documented_extraction_simultaneous_with_scaling_overage_dashboard": dash_overage,
        "overage_evidence": "Agent 4 documented paid reference $3/M blocks and $175/TiB; not independently verified; not live-verified",
        "canonical_complete_sequenced_tip_month_usd": round(hybrid.GRAPH_SCALING_USD + headers_offset, 2),
        "canonical_complete_simultaneous_usd": round(hybrid.GRAPH_SCALING_USD + hybrid.PINAX_PRO_USD + headers_offset, 2),
        "canonical_complete_simultaneous_with_scaling_overage_writer_usd": round(
            writer_overage["cash_usd_if_base_plan"] + headers_offset, 2
        ),
        "verification_every_block_payg_usd": headers_full,
        "verification_every_block_payg_free_offset_usd": headers_offset,
        "verification_dashboard_every_block_payg_usd": dash_headers_full,
        "verification_dashboard_every_block_payg_free_offset_usd": dash_headers_offset,
        "history_every_block_header_cu": history_header_cu,
        "history_every_block_header_payg_usd": history_headers_full,
        "history_every_block_header_payg_free_offset_usd": history_headers_offset,
        "history_month_scaling_plus_every_block_headers_usd": round(hybrid.GRAPH_SCALING_USD + history_headers_offset, 2),
        "pinax_pro_mixed_1000b_blocks": pinax_pro_mixed,
        "pinax_pro_two_mixed_months_cover_history": pinax_pro_mixed * 2 >= hybrid.HISTORY_BLOCKS,
        "canonical_note": "Canonical complete rows price continuous every-block headers. History every-block headers are a separate CU bill. Sampled historical verification remains DISCUSSION REQUIRED.",
        "optional_alchemy_rpc_only_staylive_usd": staylive,
        "optional_alchemy_rpc_catalog_worst_case_payg_usd": catalog_worst,
        "optional_alchemy_rpc_note": "PAYG remains an optional comparison. Account capabilities unprobed. Not a partnership or credit path.",
        "purchases_authorized": False,
    }


def monthly_scenarios() -> list[dict[str, Any]]:
    spend = minimum_spend()
    headers_offset = spend["verification_every_block_payg_free_offset_usd"]
    return [
        {
            "id": "zero_paid",
            "cash_usd": 0.0,
            "covers_complete_history": False,
            "covers_continuous": False,
            "covers_every_block_verification": False,
            "note": "Development, incomplete Graph Free slices, sparse Alchemy Free verification, explicit gaps.",
        },
        {
            "id": "extraction_pinax_pro_sequenced",
            "cash_usd": 49.0,
            "covers_complete_history": True,
            "covers_continuous": True,
            "same_month_history_and_tip": False,
            "covers_every_block_verification": False,
            "note": "Pinax Pro if later verified. History needs two mixed months at 1,000 B/block. Live unverified.",
        },
        {
            "id": "extraction_sequenced",
            "cash_usd": 100.0,
            "covers_complete_history": True,
            "covers_continuous": True,
            "same_month_history_and_tip": False,
            "covers_every_block_verification": False,
            "note": "Graph Scaling if terms later verify. History month, then continuous months. Verification remains incomplete on Alchemy Free.",
        },
        {
            "id": "extraction_simultaneous",
            "cash_usd": 149.0,
            "covers_complete_history": True,
            "covers_continuous": True,
            "same_month_history_and_tip": True,
            "covers_every_block_verification": False,
            "note": "Graph Scaling + Pinax Pro at multiplier 1 if both later verify. Pinax overage unknown.",
        },
        {
            "id": "canonical_sequenced_tip_month",
            "cash_usd": spend["canonical_complete_sequenced_tip_month_usd"],
            "covers_complete_history": True,
            "covers_continuous": True,
            "same_month_history_and_tip": False,
            "covers_every_block_verification": True,
            "verification_cu": 336_600_000,
            "note": "Scaling $100 plus every-block header PAYG with Free offset. Optional Alchemy PAYG comparison.",
        },
        {
            "id": "canonical_simultaneous",
            "cash_usd": spend["canonical_complete_simultaneous_usd"],
            "covers_complete_history": True,
            "covers_continuous": True,
            "same_month_history_and_tip": True,
            "covers_every_block_verification": True,
            "verification_cu": 336_600_000,
            "note": "Scaling + Pinax Pro + every-block header PAYG with Free offset.",
        },
        {
            "id": "optional_alchemy_rpc_only",
            "cash_usd": spend["optional_alchemy_rpc_only_staylive_usd"],
            "covers_complete_history": False,
            "covers_continuous": True,
            "covers_every_block_verification": True,
            "note": "Accepted 10-block stay-live PAYG. History remains a separate job. No credits assumed.",
        },
    ]


def provider_evaluation() -> list[dict[str, Any]]:
    return [
        {
            "provider": "The Graph",
            "native_unit": "processed blocks + egress",
            "documented": "Free 7M blocks, 5 GiB, 5 workers, 2 streams. Scaling $100 / 155M / 500 GiB documented paid reference. Agent 4 overage $3/M and $175/TiB.",
            "live_verified": False,
            "guaranteed_for_coverage": False,
            "honest_role": "Primary shared Substreams historical and near-head extraction after later approval. Free quota is documented, stream unverified.",
            "blockers": "Live stream, multipliers, Free cutoff, worker-header honor, independently verified Scaling terms.",
        },
        {
            "provider": "Pinax",
            "native_unit": "shared USD",
            "documented": "Free $25 shared. Pro $49 / $200 included. $1.75/M blocks, $150/TiB, RPC $6/M.",
            "live_verified": False,
            "guaranteed_for_coverage": False,
            "honest_role": "Optional second Substreams path after live verification. Shared ledger with Pinax RPC.",
            "blockers": "Live unverified. Pro overage unknown. Free workers fixed at 5. Agent 1 Pinax RPC live note not found.",
        },
        {
            "provider": "Chainstack",
            "native_unit": "RU",
            "documented": "Free 3M RU, extra usage disabled. Growth $49 archive.",
            "live_verified": False,
            "guaranteed_for_coverage": False,
            "honest_role": "Limited documented full-node RPC pending confirmation. Archive is paid Growth.",
            "blockers": "100-block getLogs and 25 RPS still need confirmation. Agent 1 live-validation note not found. 3M RU cannot every-block verify 16.83M headers if 1 RU/header.",
        },
        {
            "provider": "dRPC",
            "native_unit": "CU",
            "documented": "Free 50M CU. Agent 5: Free archive No; Free-key Robinhood access conflicting; cutoff unknown.",
            "live_verified": False,
            "guaranteed_for_coverage": False,
            "honest_role": "Excluded from guaranteed coverage.",
            "blockers": "Access conflict, archive No, cutoff unknown, Robinhood getLogs range unknown.",
        },
        {
            "provider": "Validation Cloud",
            "native_unit": "CU",
            "documented": "Free 50M CU. Documented archive, 2,000-block logs, getLogs 80 CU, header 40 CU. Free cutoff unknown.",
            "live_verified": False,
            "guaranteed_for_coverage": False,
            "honest_role": "Stronger documented RPC candidate than dRPC Free. Still unprobed and excluded from guarantee.",
            "blockers": "Free cutoff unknown. Free-plan archive assumed from chain table. Unprobed.",
        },
        {
            "provider": "QuickNode",
            "native_unit": "credits",
            "documented": "Trial 10M credits. Remaining credits, expiry, and hard limits unconfirmed.",
            "live_verified": False,
            "guaranteed_for_coverage": False,
            "honest_role": "Disabled until hard limits exist.",
            "blockers": "Account plan unknown. Paid overage documented. No stream authorized.",
        },
        {
            "provider": "Goldsky",
            "native_unit": "credits",
            "documented": "Starter $100 one-time. Pause at zero. Remaining and expiry unknown.",
            "live_verified": False,
            "guaranteed_for_coverage": False,
            "honest_role": "Disabled. Starter cannot be assumed to run Raw Blocks plus Raw Logs.",
            "blockers": "Remaining credits unknown. Size-S fitness unmeasured. Insert letter conflicting.",
        },
        {
            "provider": "Alchemy",
            "native_unit": "CU",
            "documented": "Free 30M CU, 10-block getLogs, 300 CU/s. PAYG $0.50/M then $0.45/M; FAQ $0.525/M.",
            "live_verified": True,
            "guaranteed_for_coverage": True,
            "honest_role": "Optional RPC adapter and verification path. No credits, partnership, discounts, or engineering assistance.",
            "blockers": "Free cannot catch up or stay live. PAYG account capabilities unprobed.",
        },
    ]


def self_host_break_even() -> dict[str, Any]:
    spend = minimum_spend()
    hosted = {
        "zero_paid_incomplete": 0.0,
        "extraction_pinax_pro_sequenced": 49.0,
        "extraction_sequenced": 100.0,
        "extraction_simultaneous": 149.0,
        "canonical_sequenced_tip_month": spend["canonical_complete_sequenced_tip_month_usd"],
        "canonical_simultaneous": spend["canonical_complete_simultaneous_usd"],
        "history_every_block_headers": spend["history_every_block_header_payg_free_offset_usd"],
        "optional_alchemy_rpc_200block_staylive": round(model.payg_usd(1_280_763_000), 2),
        "optional_alchemy_rpc_staylive": spend["optional_alchemy_rpc_only_staylive_usd"],
    }
    bands = (50, 100, 150, 250, 500, 1000)
    rows = []
    for assumed in bands:
        rows.append(
            {
                "assumed_self_host_usd_month": assumed,
                "label": "assumption, not a quote",
                "below_pinax_pro_extraction": assumed < hosted["extraction_pinax_pro_sequenced"],
                "below_extraction_sequenced": assumed < hosted["extraction_sequenced"],
                "below_extraction_simultaneous": assumed < hosted["extraction_simultaneous"],
                "below_canonical_sequenced": assumed < hosted["canonical_sequenced_tip_month"],
                "below_canonical_simultaneous": assumed < hosted["canonical_simultaneous"],
                "below_history_headers": assumed < hosted["history_every_block_headers"],
                "below_rpc_200block_staylive": assumed < hosted["optional_alchemy_rpc_200block_staylive"],
                "below_rpc_staylive": assumed < hosted["optional_alchemy_rpc_staylive"],
            }
        )
    return {
        "self_host_monthly_cost_usd": None,
        "status": "unknown; no node invoice, disk quote, or bandwidth measurement",
        "inequalities": {
            "versus_pinax_pro_extraction": "S < 49 and same incomplete job",
            "versus_extraction_sequenced": "S < 100",
            "versus_extraction_simultaneous": "S < 149",
            "versus_canonical_sequenced": f"S < {hosted['canonical_sequenced_tip_month']}",
            "versus_canonical_simultaneous": f"S < {hosted['canonical_simultaneous']}",
            "versus_history_headers": f"S < {hosted['history_every_block_headers']} and headers only",
            "versus_rpc_200block_staylive": f"S < {hosted['optional_alchemy_rpc_200block_staylive']}",
            "versus_rpc_staylive": f"S < {hosted['optional_alchemy_rpc_staylive']}",
        },
        "hosted_comparison_usd": hosted,
        "assumption_bands": rows,
        "must_measure": [
            "Robinhood Chain 4663 node software and sync source",
            "archive depth from blocks 8928 and 9070",
            "eth_getLogs range, receipts, and eth_call",
            "reorg and checkpoint behavior versus hosted RPC",
            "hardware, disk, and bandwidth for chain growth",
            "hosting, backups, monitoring, and isolation from trading RPC",
            "operator on-call and upgrade path",
            "actual monthly invoice",
        ],
        "agent4_note": "Substreams is not a self-hosted substitute.",
        "recommendation": "Keep Plan C deferred unless a later quote shows S below the cheapest sustainable hosted complete-coverage cost.",
    }


def recommendation() -> dict[str, Any]:
    return {
        "primary_strategy": "provider-independent free-first architecture",
        "priority": [
            "Verified free-provider capacity: Alchemy Free RPC as optional verification adapter",
            "Documented Graph Free historical slices after later stream approval",
            "Shared Substreams package dexomo-discovery-filtered-v1 for history and near-head",
            "Provider diversification and capability-based routing",
            "Minimum-cost paid expansion only after capability verification",
            "Self-hosted infrastructure as a longer-term alternative after quotes exist",
        ],
        "cheapest_sustainable": {
            "now_zero_paid": "$0 incomplete coverage with explicit gaps",
            "first_paid_extraction_if_verified": "Pinax Pro $49 sequenced across two history months, or Graph Scaling $100 if one-month history is required",
            "simultaneous_extraction_if_verified": "Graph Scaling + Pinax Pro $149, or Scaling plus documented overage if later verified",
            "canonical_complete": "extraction plus every-block header verification; Alchemy PAYG is optional",
            "do_not_use": "Alchemy credits, partnership discounts, or unverified free allowances",
        },
        "activation_sequence_changed": False,
        "discussion_required": True,
    }


def build_report() -> dict[str, Any]:
    inputs = load_inputs()
    bytes_per_block = int(inputs["agent4_substreams"]["default_egress_bytes_per_block"])
    writer_gap = coverage_gap(hybrid.WRITER_BLOCKS_PER_MONTH, bytes_per_block)
    dash_gap = coverage_gap(hybrid.DASHBOARD_BLOCKS_PER_MONTH, bytes_per_block)
    stay = hybrid.staylive_daily_breakdown(hybrid.WRITER_BLOCKS_PER_DAY, 10)
    stay200 = hybrid.staylive_daily_breakdown(hybrid.WRITER_BLOCKS_PER_DAY, 200)
    return {
        "meta": {
            "analysis_date": ANALYSIS_DATE,
            "accepted_rpc_baseline_commit": ACCEPTED_RPC_BASELINE,
            "accepted_hybrid_baseline_commit": ACCEPTED_HYBRID_BASELINE,
            "inventory_date": model.INVENTORY_DATE,
            "finalized_head": model.FINALIZED_HEAD,
            "confirmed_head": model.CONFIRMED_HEAD,
            "head_is_current_live_observation": False,
            "live_provider_requests": False,
            "alchemy_credits_assumed": False,
            "alchemy_partnership_assumed": False,
            "modeled_growth_sensitivity_not_a_live_head": {
                "days_after_inventory": DAYS_AFTER_INVENTORY,
                "writer_blocks": DAYS_AFTER_INVENTORY * model.BLOCKS_PER_DAY,
                "dashboard_blocks": DAYS_AFTER_INVENTORY * 800_000,
            },
            "accepted_rpc_figures_preserved": {
                "live_catchup_cu": model.ACCEPTED_LIVE_CATCHUP_CU,
                "paid_2000_catchup_cu": model.ACCEPTED_PAID_2000_CATCHUP_CU,
                "staylive_cu_month": model.ACCEPTED_STAYLIVE_FULL_CU_MONTH,
                "staylive_cu_s": model.ACCEPTED_STAYLIVE_FULL_CU_S,
                "staylive_200_cu_month": 1_280_763_000,
            },
            "accepted_hybrid_figures_preserved": {
                "history_blocks": hybrid.HISTORY_BLOCKS,
                "combined_mixed_1000b": 18_621_295.12,
                "graph_scaling_usd": hybrid.GRAPH_SCALING_USD,
                "pinax_pro_usd": hybrid.PINAX_PRO_USD,
            },
        },
        "inputs": inputs,
        "accepted_staylive_reconstruction": stay,
        "accepted_200block_staylive_reconstruction": stay200,
        "guaranteed_free": guaranteed_free_capacity(bytes_per_block),
        "theoretical_free": theoretical_free_capacity(bytes_per_block),
        "coverage_gap": {
            "writer_561k": writer_gap,
            "dashboard_24m": dash_gap,
        },
        "zero_paid_workloads": zero_paid_workloads(),
        "minimum_spend": minimum_spend(),
        "monthly_scenarios": monthly_scenarios(),
        "provider_evaluation": provider_evaluation(),
        "self_host_break_even": self_host_break_even(),
        "recommendation": recommendation(),
        "optional_alchemy_payg_comparison": {
            "staylive_10block_usd": round(model.payg_usd(model.ACCEPTED_STAYLIVE_FULL_CU_MONTH), 2),
            "staylive_10block_faq_usd": round(model.payg_faq_usd(model.ACCEPTED_STAYLIVE_FULL_CU_MONTH), 2),
            "staylive_200block_usd": round(model.payg_usd(1_280_763_000), 2),
            "every_block_headers_usd": round(model.payg_usd(model.ACCEPTED_HYBRID_HEADER_CU_MONTH), 2),
            "credits_usd": 0,
        },
        "evidence_classes": {
            "theoretical_capacity": "arithmetic from allowances and labeled assumptions",
            "documented_allowance": "Graph Free, Pinax prices, Alchemy Free/PAYG, Agent 4/5 docs",
            "owner_dashboard_evidence": "Graph Scaling $100 / 155M / 500 GiB; Pinax Pro $49 / $200",
            "agent4_paid_reference": "Graph Scaling overage $3/M blocks and $175/TiB",
            "offline_tested": "accepted RPC/hybrid models and Agent 4 shared package fixtures",
            "live_verified": "Alchemy Free RPC from the earlier accepted pass; no new live verification in this pass",
        },
    }


def main() -> None:
    report = build_report()
    out = Path(__file__).resolve().parent / "free-first-model-output.json"
    out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {out}")
    print("accepted_catchup", report["meta"]["accepted_rpc_figures_preserved"]["live_catchup_cu"])
    print("credits_assumed", report["meta"]["alchemy_credits_assumed"])
    print("min_canonical_simultaneous", report["minimum_spend"]["canonical_complete_simultaneous_usd"])
    print("self_host_cost", report["self_host_break_even"]["self_host_monthly_cost_usd"])


if __name__ == "__main__":
    main()
