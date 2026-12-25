#!/usr/bin/env python3
"""Supplementary hybrid capacity model.

Preserves the accepted e3a3349 RPC baseline. Does not rebuild catch-up or
stay-live figures. No sockets, provider calls, or database access.

Units stay native. CU, processed blocks, egress bytes, and USD are never added.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import model

ANALYSIS_DATE = "2026-12-25"
ACCEPTED_RPC_BASELINE = "e3a3349"
GIB = 1024 ** 3
TIB = 1024 ** 4

GRAPH_FREE_BLOCKS = 7_000_000
GRAPH_FREE_EGRESS_BYTES = 5 * GIB
GRAPH_FREE_WORKERS = 5
GRAPH_FREE_STREAMS = 2

# Owner-reported Graph Market dashboard. Not independently verified commercial terms.
GRAPH_SCALING_USD = 100.0
GRAPH_SCALING_BLOCKS = 155_000_000
GRAPH_SCALING_EGRESS_BYTES = 500 * GIB
GRAPH_SCALING_WORKERS = 15
GRAPH_SCALING_STREAMS = 5

PINAX_FREE_USD = 25.0
PINAX_PRO_USD = 49.0
PINAX_PRO_INCLUDED_USD = 200.0
PINAX_USD_PER_M_BLOCKS = 1.75
PINAX_USD_PER_TIB = 150.0
PINAX_USD_PER_M_RPC = 6.0

HISTORY_BLOCKS = model.CONFIRMED_HEAD - model.V2_FACTORY_START + 1  # 144_786_121
WRITER_BLOCKS_PER_DAY = model.BLOCKS_PER_DAY
WRITER_BLOCKS_PER_MONTH = model.BLOCKS_PER_MONTH
DASHBOARD_BLOCKS_PER_MONTH = 24_000_000
DASHBOARD_BLOCKS_PER_DAY = DASHBOARD_BLOCKS_PER_MONTH / 30

BYTES_PER_BLOCK_SENSITIVITY = (200, 1_000, 4_000, 16_000)
REPLAY_SENSITIVITY = (0.0, 0.05, 0.10, 0.25)
MULTIPLIER_SENSITIVITY = (1.0, 1.5, 2.0, 3.0)

INPUTS_PATH = Path(__file__).resolve().parent / "sensitivity-inputs.json"


def load_inputs() -> dict[str, Any]:
    return json.loads(INPUTS_PATH.read_text(encoding="utf-8"))


def resolved_agent4(inputs: dict[str, Any]) -> dict[str, Any]:
    agent4 = inputs["agent4_substreams"]
    multiplier = agent4["processing_multiplier"]
    egress = agent4["egress_bytes_per_block"]
    replay = agent4["replay_overhead_fraction"]
    shared = agent4["shared_module_billed_once"]
    return {
        "processing_multiplier": agent4["default_processing_multiplier"] if multiplier is None else multiplier,
        "processing_multiplier_source": "default assumption" if multiplier is None else "Agent 4 finding",
        "egress_bytes_per_block": agent4["default_egress_bytes_per_block"] if egress is None else egress,
        "egress_source": "default assumption" if egress is None else "Agent 4 finding",
        "replay_overhead_fraction": agent4["default_replay_overhead_fraction"] if replay is None else replay,
        "replay_source": "default assumption" if replay is None else "Agent 4 finding",
        "shared_module_billed_once": agent4["default_shared_module_billed_once"] if shared is None else shared,
        "shared_source": "default assumption" if shared is None else "Agent 4 finding",
    }


def pinax_usd(blocks: float = 0, rpc_requests: float = 0, egress_bytes: float = 0) -> float:
    return (
        blocks / 1_000_000 * PINAX_USD_PER_M_BLOCKS
        + rpc_requests / 1_000_000 * PINAX_USD_PER_M_RPC
        + egress_bytes / TIB * PINAX_USD_PER_TIB
    )


def pinax_blocks_if_all(usd: float) -> int:
    return int(usd / PINAX_USD_PER_M_BLOCKS * 1_000_000)


def pinax_mixed_block_cap(usd: float, bytes_per_block: int) -> int:
    """Max processed blocks when processing and egress share one included USD ledger."""
    per_block = PINAX_USD_PER_M_BLOCKS / 1_000_000 + (bytes_per_block / TIB) * PINAX_USD_PER_TIB
    return int(usd / per_block)


def graph_egress_block_cap(egress_bytes: int, bytes_per_block: int) -> float:
    return egress_bytes / bytes_per_block


def binding_graph_capacity(processed_cap: int, egress_bytes: int, bytes_per_block: int) -> dict[str, Any]:
    egress_cap = graph_egress_block_cap(egress_bytes, bytes_per_block)
    binding = min(processed_cap, egress_cap)
    return {
        "processed_block_cap": processed_cap,
        "egress_block_cap": egress_cap,
        "binding_blocks": binding,
        "binds_on": "egress" if egress_cap < processed_cap else "processed-blocks",
        "bytes_per_block": bytes_per_block,
    }


def billed_blocks(chain_blocks: float, multiplier: float, replay: float) -> float:
    return chain_blocks * multiplier * (1.0 + replay)


def staylive_daily_breakdown(blocks_per_day: int, getlogs_cap: int) -> dict[str, Any]:
    """Reconstruct accepted stay-live drivers from alchemy-catchup-budget.ts."""
    windows = math.ceil(blocks_per_day / model.NEAR_HEAD_BATCH)
    getlogs = math.ceil(blocks_per_day / getlogs_cap * 3 * model.RECONCILE)
    header_cu = math.ceil((blocks_per_day / model.NEAR_HEAD_BATCH) * 2 * 65 * model.HEADER_CU)
    getlogs_cu = getlogs * model.GETLOGS_CU
    head_cu = windows * 2 * 2 * model.HEAD_CU
    timestamp_cu = blocks_per_day * 2 * model.HEADER_CU
    tx_cu = blocks_per_day * model.TX_CU
    daily = getlogs_cu + header_cu + head_cu + timestamp_cu + tx_cu
    return {
        "blocks_per_day": blocks_per_day,
        "getlogs_cap": getlogs_cap,
        "windows": windows,
        "getlogs_cu": getlogs_cu,
        "window_header_cu": header_cu,
        "head_cu": head_cu,
        "timestamp_cu": timestamp_cu,
        "v4_tx_cu": tx_cu,
        "daily_cu": daily,
        "cu_s": daily / model.SECONDS_PER_DAY,
        "month_cu": daily * model.DAYS_PER_MONTH,
        "payg_usd": round(model.payg_usd(daily * model.DAYS_PER_MONTH), 2),
    }


def optimized_rpc_sensitivity(blocks_per_day: int, getlogs_cap: int) -> dict[str, Any]:
    """Discussion-only CU sensitivities. Not adopted. Integrity stays intact."""
    base = staylive_daily_breakdown(blocks_per_day, getlogs_cap)
    windows = base["windows"]
    getlogs_cu = base["getlogs_cu"]
    head_cu = base["head_cu"]
    coalesced_ts = blocks_per_day * model.HEADER_CU
    coalesced_headers = math.ceil((blocks_per_day / model.NEAR_HEAD_BATCH) * 1 * 65 * model.HEADER_CU)
    receipt_tx = 0
    cases = {
        "accepted_current": base["daily_cu"],
        "hash_checked_timestamp_coalesce": getlogs_cu + base["window_header_cu"] + head_cu + coalesced_ts + base["v4_tx_cu"],
        "plus_coalesced_window_headers": getlogs_cu + coalesced_headers + head_cu + coalesced_ts + base["v4_tx_cu"],
        "plus_receipt_from_after_identity_proof": getlogs_cu + coalesced_headers + head_cu + coalesced_ts + receipt_tx,
    }
    rows = []
    for name, daily in cases.items():
        month = daily * model.DAYS_PER_MONTH
        rows.append(
            {
                "case": name,
                "daily_cu": daily,
                "cu_s": daily / model.SECONDS_PER_DAY,
                "month_cu": month,
                "payg_usd": round(model.payg_usd(month), 2),
                "status": "accepted baseline" if name == "accepted_current" else "DISCUSSION REQUIRED; not adopted",
            }
        )
    return {"base": base, "rows": rows}


def chain_scenarios() -> list[dict[str, Any]]:
    return [
        {
            "id": "writer_561k",
            "blocks_per_day": WRITER_BLOCKS_PER_DAY,
            "blocks_per_month": WRITER_BLOCKS_PER_MONTH,
            "evidence": "accepted writer/offline model rate",
        },
        {
            "id": "dashboard_24m",
            "blocks_per_day": DASHBOARD_BLOCKS_PER_DAY,
            "blocks_per_month": DASHBOARD_BLOCKS_PER_MONTH,
            "evidence": "Graph dashboard / feasibility note ~24M blocks/month; owner-reported network growth, not a 2026-12-25 live measurement",
        },
    ]


def verification_costs(blocks_per_month: int, sample_rate: float) -> dict[str, Any]:
    every = blocks_per_month * model.HEADER_CU
    sampled = int(every * sample_rate)
    free_header_reads = model.ALCHEMY_FREE_CU_MONTH // model.HEADER_CU
    return {
        "blocks_per_month": blocks_per_month,
        "every_block_header_cu": every,
        "every_block_header_payg_usd": round(model.payg_usd(every), 2),
        "sample_rate": sample_rate,
        "sampled_header_cu": sampled,
        "sampled_header_payg_usd": round(model.payg_usd(sampled), 2),
        "alchemy_free_header_reads": free_header_reads,
        "alchemy_free_every_block_share": free_header_reads / blocks_per_month,
        "every_block_fits_alchemy_free": every <= model.ALCHEMY_FREE_CU_MONTH,
        "sampled_fits_alchemy_free": sampled <= model.ALCHEMY_FREE_CU_MONTH,
        "history_every_block_header_cu": HISTORY_BLOCKS * model.HEADER_CU,
        "history_sampled_header_cu": int(HISTORY_BLOCKS * sample_rate) * model.HEADER_CU,
        "label": "RPC verification cost; separate from Substreams processed blocks",
    }


def history_months(capacity_blocks: float, billed_history: float) -> float | None:
    if capacity_blocks <= 0:
        return None
    return billed_history / capacity_blocks


def free_first_allocation(scenario: dict[str, Any], bytes_per_block: int, multiplier: float, replay: float) -> dict[str, Any]:
    monthly = scenario["blocks_per_month"]
    billed_tip = billed_blocks(monthly, multiplier, replay)
    billed_hist = billed_blocks(HISTORY_BLOCKS, multiplier, replay)
    graph = binding_graph_capacity(GRAPH_FREE_BLOCKS, GRAPH_FREE_EGRESS_BYTES, bytes_per_block)
    pinax_processing_cap = pinax_blocks_if_all(PINAX_FREE_USD)
    pinax_mixed_cap = pinax_mixed_block_cap(PINAX_FREE_USD, bytes_per_block)
    pinax_egress_usd = pinax_usd(egress_bytes=pinax_processing_cap * bytes_per_block)
    pinax_fits_if_processing_max = pinax_usd(blocks=pinax_processing_cap, egress_bytes=pinax_processing_cap * bytes_per_block) <= PINAX_FREE_USD
    # Non-overlapping: Graph Free takes historical slices first. Pinax Free takes remaining history, then tip only if history is not assigned.
    graph_hist = min(graph["binding_blocks"], billed_hist)
    remaining_hist = max(0.0, billed_hist - graph_hist)
    pinax_hist = min(pinax_mixed_cap, remaining_hist)
    leftover_hist = max(0.0, remaining_hist - pinax_hist)
    pinax_tip = 0.0
    graph_tip = 0.0
    return {
        "scenario": scenario["id"],
        "bytes_per_block": bytes_per_block,
        "multiplier": multiplier,
        "replay": replay,
        "graph_free": graph,
        "pinax_free_processing_cap_egress_ignored": pinax_processing_cap,
        "pinax_free_mixed_cap": pinax_mixed_cap,
        "combined_mixed_blocks": graph["binding_blocks"] + pinax_mixed_cap,
        "combined_mixed_covers_near_head": (graph["binding_blocks"] + pinax_mixed_cap) >= billed_tip,
        "pinax_free_egress_usd_at_processing_cap": round(pinax_egress_usd, 4),
        "pinax_free_processing_cap_fits_with_egress": pinax_fits_if_processing_max,
        "allocation": {
            "graph_historical_blocks": graph_hist,
            "pinax_historical_blocks": pinax_hist,
            "graph_near_head_blocks": graph_tip,
            "pinax_near_head_blocks": pinax_tip,
            "duplicate_ranges": False,
        },
        "billed_history_blocks": billed_hist,
        "billed_near_head_blocks": billed_tip,
        "history_remaining_after_one_free_month": leftover_hist,
        "near_head_covered": False,
        "reason_near_head_uncovered": "Free-first allocation reserves Graph and Pinax for non-overlapping historical slices. Combined free capacity still cannot honestly cover continuous near-head plus remaining history.",
        "pinax_guaranteed": False,
        "label": "theoretical free-first capacity; Pinax live unverified",
    }


def paid_hybrid_rows() -> list[dict[str, Any]]:
    writer_headers = verification_costs(WRITER_BLOCKS_PER_MONTH, 0.10)
    return [
        {
            "budget_usd": 0,
            "config": "Graph Free historical slices + Pinax Free remaining history if later verified + Alchemy Free sampled verification",
            "cash_usd": 0,
            "covers_history_one_month": False,
            "covers_near_head": False,
            "alchemy_role": "verification RPC within 30M CU; Free supports about 8.9% writer-rate header sample, not a 10% sample",
        },
        {
            "budget_usd": 50,
            "config": "Pinax Pro $49 if later verified; Alchemy Free verification",
            "cash_usd": 49,
            "covers_history_dedicated_month": False,
            "covers_near_head_dedicated_month": True,
            "covers_history_and_near_head_same_month": False,
            "note": "Pinax Pro 114.3M processed blocks covers writer-rate or 24M tip, not full 144.8M history in one month at multiplier 1. Live unverified. Overage unknown.",
        },
        {
            "budget_usd": 100,
            "config": "Graph Scaling $100 owner-reported; Alchemy Free/PAYG verification",
            "cash_usd": 100,
            "covers_history_dedicated_month": True,
            "covers_near_head_dedicated_month": True,
            "covers_history_and_near_head_same_month": False,
            "note": "155M processed blocks covers 144.8M dedicated history at multiplier 1, or near-head, but 144.8M + 16.83M exceeds 155M. Dashboard evidence only.",
        },
        {
            "budget_usd": 250,
            "config": "Graph Scaling $100 + Pinax Pro $49 + leftover Alchemy PAYG verification",
            "cash_usd": 250,
            "leftover_usd": 101,
            "covers_history_dedicated_month": True,
            "covers_near_head_dedicated_month": True,
            "covers_history_and_near_head_same_month": True,
            "note": "Non-overlapping: Graph history, Pinax near-head, Alchemy verification. Combined 155M+114.3M covers history and tip at multiplier 1 if both plans are live. Scaling plus every-block header PAYG with Free offset is $252.97 and does not fit $250. Purchases unauthorized.",
        },
        {
            "budget_usd": 500,
            "config": "Graph Scaling $100 + Pinax Pro $49 + Alchemy PAYG verification and residual RPC",
            "cash_usd": 500,
            "leftover_usd": 351,
            "covers_history_dedicated_month": True,
            "covers_near_head_dedicated_month": True,
            "covers_history_and_near_head_same_month": True,
            "every_block_headers_payg_usd": writer_headers["every_block_header_payg_usd"],
            "note": "Leftover $351 still cannot fund current 10-block RPC stay-live. Hybrid verification can fit.",
        },
    ]


def credit_runway() -> dict[str, Any]:
    current = model.payg_usd(model.ACCEPTED_STAYLIVE_FULL_CU_MONTH)
    optimized = model.payg_usd(1_280_763_000)
    headers = model.payg_usd(model.ACCEPTED_HYBRID_HEADER_CU_MONTH)
    catchup_10 = model.payg_usd(model.ACCEPTED_LIVE_CATCHUP_CU)
    catchup_2k = model.payg_usd(model.ACCEPTED_PAID_2000_CATCHUP_CU)
    rows = []
    for credits in (5_000, 10_000, 15_000):
        rows.append(
            {
                "credits_usd": credits,
                "status": "hypothetical; not granted",
                "current_10block_staylive_months": round(credits / current, 2),
                "optimized_200block_staylive_months": round(credits / optimized, 2),
                "hybrid_every_block_header_months": round(credits / headers, 2),
                "current_after_10block_catchup_months": round((credits - catchup_10) / current, 2),
                "optimized_after_2000block_catchup_months": round((credits - catchup_2k) / optimized, 2),
                "covers_6_current_months": credits / 6 >= current,
                "covers_12_current_months": credits / 12 >= current,
                "covers_6_optimized_months": credits / 6 >= optimized,
                "covers_12_optimized_months": credits / 12 >= optimized,
            }
        )
    return {
        "credits_granted": False,
        "current_10block_payg_usd": round(current, 2),
        "optimized_200block_payg_usd": round(optimized, 2),
        "hybrid_header_payg_usd": round(headers, 2),
        "catchup_10block_payg_usd": round(catchup_10, 2),
        "catchup_2000_payg_usd": round(catchup_2k, 2),
        "rows": rows,
        "future_workload_exclusions": [
            "complete protocol history",
            "V2 trade replay",
            "V3",
            "liquidity and candles",
            "trading/autopilot/agent RPC",
        ],
    }


def cost_comparison() -> list[dict[str, Any]]:
    current = staylive_daily_breakdown(WRITER_BLOCKS_PER_DAY, 10)
    ranged = staylive_daily_breakdown(WRITER_BLOCKS_PER_DAY, 200)
    headers = verification_costs(WRITER_BLOCKS_PER_MONTH, 0.10)
    return [
        {
            "architecture": "Current Alchemy RPC-only",
            "cash_usd_month": current["payg_usd"],
            "native": {"alchemy_cu_month": current["month_cu"]},
            "covers_near_head": False,
            "note": "Accepted 10-block stay-live. Free cannot run it. PAYG cash assumes paid monthly CU.",
        },
        {
            "architecture": "Optimized larger-range Alchemy RPC",
            "cash_usd_month": ranged["payg_usd"],
            "native": {"alchemy_cu_month": ranged["month_cu"]},
            "covers_near_head": False,
            "note": "Accepted 200-block stay-live. Near-head batch binds. Paid range unprobed.",
        },
        {
            "architecture": "Graph Substreams plus Alchemy verification",
            "cash_usd_month": GRAPH_SCALING_USD,
            "native": {
                "graph_processed_blocks": GRAPH_SCALING_BLOCKS,
                "alchemy_every_block_header_cu": headers["every_block_header_cu"],
            },
            "covers_near_head": True,
            "note": "Uses owner-reported Scaling $100. Free Graph cannot cover tip. Verification CU remains. Stream unverified.",
        },
        {
            "architecture": "Pinax Substreams plus Alchemy verification",
            "cash_usd_month": PINAX_PRO_USD,
            "native": {
                "pinax_included_usd": PINAX_PRO_INCLUDED_USD,
                "pinax_blocks_if_all_processing": pinax_blocks_if_all(PINAX_PRO_INCLUDED_USD),
                "alchemy_every_block_header_cu": headers["every_block_header_cu"],
            },
            "covers_near_head": True,
            "note": "Pinax live unverified. Shared $200 must also pay egress and any Pinax RPC. Overage unknown. Full history exceeds one Pro month at multiplier 1.",
        },
        {
            "architecture": "Graph and Pinax combined free-first extraction",
            "cash_usd_month": 0,
            "native": {
                "graph_free_blocks": GRAPH_FREE_BLOCKS,
                "pinax_free_blocks_if_all_processing": pinax_blocks_if_all(PINAX_FREE_USD),
            },
            "covers_near_head": False,
            "note": "Theoretical combined 21.29M processed blocks. Pinax excluded from guarantee. Incomplete by design.",
        },
    ]


def build_report() -> dict[str, Any]:
    inputs = load_inputs()
    agent4 = resolved_agent4(inputs)
    sample_rate = inputs["verification"]["sample_rate"]
    bytes_per_block = int(agent4["egress_bytes_per_block"])
    multiplier = float(agent4["processing_multiplier"])
    replay = float(agent4["replay_overhead_fraction"])

    accepted_stay = staylive_daily_breakdown(WRITER_BLOCKS_PER_DAY, 10)
    accepted_200 = staylive_daily_breakdown(WRITER_BLOCKS_PER_DAY, 200)

    egress_rows = []
    for bpb in BYTES_PER_BLOCK_SENSITIVITY:
        egress_rows.append(
            {
                "bytes_per_block": bpb,
                "graph_free": binding_graph_capacity(GRAPH_FREE_BLOCKS, GRAPH_FREE_EGRESS_BYTES, bpb),
                "graph_scaling": binding_graph_capacity(GRAPH_SCALING_BLOCKS, GRAPH_SCALING_EGRESS_BYTES, bpb),
                "history_egress_bytes": HISTORY_BLOCKS * bpb,
                "history_egress_gib": HISTORY_BLOCKS * bpb / GIB,
                "pinax_history_egress_usd": round(pinax_usd(egress_bytes=HISTORY_BLOCKS * bpb), 4),
                "pinax_free_mixed_blocks": pinax_mixed_block_cap(PINAX_FREE_USD, bpb),
                "pinax_pro_mixed_blocks": pinax_mixed_block_cap(PINAX_PRO_INCLUDED_USD, bpb),
            }
        )

    history_capacity = []
    for scenario in chain_scenarios():
        billed_hist = billed_blocks(HISTORY_BLOCKS, multiplier, replay)
        billed_tip = billed_blocks(scenario["blocks_per_month"], multiplier, replay)
        for name, cap, cash, evidence in (
            ("graph_free", GRAPH_FREE_BLOCKS, 0.0, "documented Free allowance; stream unverified"),
            ("pinax_free", pinax_blocks_if_all(PINAX_FREE_USD), 0.0, "documented Free shared USD; live unverified"),
            ("combined_free", GRAPH_FREE_BLOCKS + pinax_blocks_if_all(PINAX_FREE_USD), 0.0, "theoretical; Pinax unverified"),
            ("graph_scaling", GRAPH_SCALING_BLOCKS, GRAPH_SCALING_USD, "owner dashboard evidence"),
            ("pinax_pro", pinax_blocks_if_all(PINAX_PRO_INCLUDED_USD), PINAX_PRO_USD, "owner-reported / feasibility; live unverified"),
        ):
            leftover = cap - billed_tip
            history_capacity.append(
                {
                    "scenario": scenario["id"],
                    "plan": name,
                    "capacity_blocks": cap,
                    "cash_usd": cash,
                    "evidence": evidence,
                    "billed_history": billed_hist,
                    "billed_near_head": billed_tip,
                    "history_months_if_dedicated": history_months(cap, billed_hist),
                    "covers_near_head": cap >= billed_tip,
                    "history_months_after_reserving_near_head": history_months(leftover, billed_hist) if leftover > 0 else None,
                }
            )

    return {
        "meta": {
            "analysis_date": ANALYSIS_DATE,
            "accepted_rpc_baseline_commit": ACCEPTED_RPC_BASELINE,
            "inventory_date": model.INVENTORY_DATE,
            "finalized_head": model.FINALIZED_HEAD,
            "confirmed_head": model.CONFIRMED_HEAD,
            "head_is_current_live_observation": False,
            "live_provider_requests": False,
            "accepted_rpc_figures_preserved": {
                "live_catchup_cu": model.ACCEPTED_LIVE_CATCHUP_CU,
                "paid_2000_catchup_cu": model.ACCEPTED_PAID_2000_CATCHUP_CU,
                "staylive_cu_month": model.ACCEPTED_STAYLIVE_FULL_CU_MONTH,
                "staylive_cu_s": model.ACCEPTED_STAYLIVE_FULL_CU_S,
                "staylive_200_cu_month": 1_280_763_000,
            },
        },
        "inputs": inputs,
        "resolved_agent4_defaults": agent4,
        "chain_scenarios": chain_scenarios(),
        "accepted_staylive_reconstruction": accepted_stay,
        "accepted_200block_staylive_reconstruction": accepted_200,
        "dashboard_rate_staylive_sensitivity": {
            "note": "Sensitivity only. Does not replace accepted 827.22 CU/s writer-rate stay-live.",
            "10block": staylive_daily_breakdown(int(DASHBOARD_BLOCKS_PER_DAY), 10),
            "200block": staylive_daily_breakdown(int(DASHBOARD_BLOCKS_PER_DAY), 200),
        },
        "optimized_rpc_sensitivity": optimized_rpc_sensitivity(WRITER_BLOCKS_PER_DAY, 10),
        "history_blocks": HISTORY_BLOCKS,
        "egress_sensitivity": egress_rows,
        "replay_sensitivity": [
            {"replay": r, "billed_history": billed_blocks(HISTORY_BLOCKS, 1.0, r)} for r in REPLAY_SENSITIVITY
        ],
        "multiplier_sensitivity": [
            {"multiplier": m, "billed_history": billed_blocks(HISTORY_BLOCKS, m, 0.0)} for m in MULTIPLIER_SENSITIVITY
        ],
        "verification": {
            "writer_rate": verification_costs(WRITER_BLOCKS_PER_MONTH, sample_rate),
            "dashboard_rate": verification_costs(DASHBOARD_BLOCKS_PER_MONTH, sample_rate),
        },
        "free_first": [
            free_first_allocation(scenario, bytes_per_block, multiplier, replay) for scenario in chain_scenarios()
        ],
        "history_capacity": history_capacity,
        "cost_comparison": cost_comparison(),
        "paid_hybrid_budgets": paid_hybrid_rows(),
        "credit_runway": credit_runway(),
        "evidence_classes": {
            "theoretical_capacity": "arithmetic from allowances and assumed multipliers/egress",
            "documented_allowance": "Graph Free, Pinax Free prices in 2026-12-24 feasibility note, Alchemy Free",
            "owner_dashboard_evidence": "Graph Scaling $100 / 155M / 500 GiB / 15 workers / 5 streams; Pinax Pro $49 / $200",
            "offline_tested": "accepted RPC writer model and fixture Substreams adapters",
            "live_verified": "none in this supplementary pass",
        },
    }


def main() -> None:
    report = build_report()
    out = Path(__file__).resolve().parent / "hybrid-model-output.json"
    out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {out}")
    print("accepted_catchup", report["meta"]["accepted_rpc_figures_preserved"]["live_catchup_cu"])
    print("staylive_daily", report["accepted_staylive_reconstruction"]["daily_cu"])
    print("history_blocks", report["history_blocks"])
    print("graph_scaling_evidence", report["inputs"]["agent5_providers"]["graph_scaling_evidence"])


if __name__ == "__main__":
    main()
