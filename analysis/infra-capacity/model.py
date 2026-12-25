#!/usr/bin/env python3
"""Offline DEXOMO infrastructure capacity and cost model.

No sockets, no provider calls, no database access.
Units stay native: CU, RU, requests, processed blocks, egress bytes, and USD
are never added together.

Accepted sizing snapshot:
  inventory inspected 2026-12-23
  finalized head 144795056
  confirmed head 144795048
This is not a 2026-12-25 live chain head.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

ANALYSIS_DATE = "2026-12-25"
INVENTORY_DATE = "2026-12-23"
CATCHUP_NOTE_DATE = "2026-12-23"
PROVIDER_FEASIBILITY_DATE = "2026-12-24"
BASELINE = "6ae758d"

FINALIZED_HEAD = 144_795_056
CONFIRMATIONS = 8
CONFIRMED_HEAD = FINALIZED_HEAD - CONFIRMATIONS  # 144_795_048
V2_LAST = 122_046_236
V4_LAST = 121_787_235
V2_SAFE = 122_046_228
V4_SAFE = 121_787_227
V2_RESUME = V2_SAFE + 1  # 122_046_229
V4_RESUME = V4_SAFE + 1  # 121_787_228
V2_FACTORY_START = 8_928
V4_POOL_MANAGER_START = 9_070
LIVE_START_BLOCK = 121_266_000
V4_RETAINED_SWAP_STOP = 121_514_685
OBSOLETE_HEAD = 122_049_283
OBSOLETE_V2_PAIR_COUNT = 44_783
CURRENT_V2_PAIRS = 498
CURRENT_V4_POOLS = 1_586
CURRENT_MARKETS = 2_084
CURRENT_ASSETS = 1_889
V4_UNRETAINED_LATER_SWAPS = 87_904
V2_UNCOVERED_PREFIX = 122_499
V4_UNCOVERED_PREFIX = 49_378

BLOCKS_PER_DAY = 561_000
BLOCKS_PER_MONTH = 16_830_000
SECONDS_PER_DAY = 86_400
DAYS_PER_MONTH = 30

GETLOGS_CU = 60
HEADER_CU = 20
HEAD_CU = 20
RECEIPT_CU = 20
CALL_CU = 20
TX_CU = 20
CHAIN_ID_CU = 5

ALCHEMY_FREE_CU_MONTH = 30_000_000
ALCHEMY_FREE_CU_S = 300
ALCHEMY_FREE_GETLOGS_BLOCKS = 10
PAYG_TIER1_CU = 300_000_000
PAYG_TIER1_USD_PER_M = 0.50
PAYG_TIER2_USD_PER_M = 0.45
PAYG_FAQ_USD_PER_M = 0.525

GRAPH_FREE_BLOCKS = 7_000_000
GRAPH_FREE_EGRESS_BYTES = 5 * 1024 * 1024 * 1024
PINAX_FREE_USD = 25.0
PINAX_USD_PER_M_BLOCKS = 1.75
PINAX_USD_PER_TIB = 150.0
PINAX_USD_PER_M_RPC = 6.0
PINAX_PRO_USD = 49.0
PINAX_PRO_INCLUDED_USD = 200.0
CHAINSTACK_FREE_RU = 3_000_000
CHAINSTACK_GROWTH_USD = 49.0
DRPC_FREE_CU = 50_000_000
VALIDATION_CLOUD_FREE_CU = 50_000_000
VALIDATION_CLOUD_GETLOGS_CU = 80
UNISWAP_RPS = 6

ACCEPTED_LIVE_CATCHUP_CU = 859_427_280
ACCEPTED_V2_CATCHUP_CU = 427_274_020
ACCEPTED_V4_CATCHUP_CU = 432_153_260
ACCEPTED_PAID_2000_CATCHUP_CU = 36_489_160
ACCEPTED_STAYLIVE_GETLOGS_CU_S = 350.625
ACCEPTED_STAYLIVE_FULL_CU_S = 827.22
ACCEPTED_STAYLIVE_FULL_CU_MONTH = 2_144_142_000
ACCEPTED_STAYLIVE_GETLOGS_CU_MONTH = 908_820_000
ACCEPTED_HYBRID_HEADER_CU_MONTH = 336_600_000
ACCEPTED_PAID_200_STAYLIVE_CU_S = 494.12

NEAR_HEAD_BEHIND = 10_000
CATCHUP_BATCH_START = 800
CATCHUP_BATCH_CAP = 2_000
NEAR_HEAD_BATCH = 200
OVERLAP_RESUME_DELTA = 7  # next from = to - 7
RECONCILE = 3
HEADER_READS_PER_WINDOW = 66

SEARCH_LOOKUPS_PER_DAY = 200
SEARCH_LOOKUP_CU = CHAIN_ID_CU + HEAD_CU + 20 + CALL_CU * 3  # 105; eth_getCode billed at default 20


def ceil_div(n: int, d: int) -> int:
    return (n + d - 1) // d


def payg_usd(cu: int) -> float:
    first = min(cu, PAYG_TIER1_CU)
    rest = max(0, cu - PAYG_TIER1_CU)
    return first / 1_000_000 * PAYG_TIER1_USD_PER_M + rest / 1_000_000 * PAYG_TIER2_USD_PER_M


def payg_faq_usd(cu: int) -> float:
    return cu / 1_000_000 * PAYG_FAQ_USD_PER_M


def hours_at(cu: int, cu_per_second: float) -> float:
    return cu / cu_per_second / 3600


def days_at(cu: int, cu_per_second: float) -> float:
    return cu / cu_per_second / SECONDS_PER_DAY


def simulate_live_catchup(
    resume: int,
    confirmed: int,
    getlogs_cap: int | None,
    catchup_kinds: int,
    near_kinds: int,
) -> dict[str, int]:
    """Reconstruct the reviewed writer windowing.

    Outer catch-up batch starts at 800 and grows by half to 2,000.
    Near-head batch is 200. Provider getLogs cap splits pages inside the
    outer window. Reconcile multiplier is 3. Headers are 66 per window
    when span > 64, matching the accepted 756,426 V2 header count.
    """
    from_block = resume
    batch = CATCHUP_BATCH_START
    windows = catchup_windows = near_windows = 0
    getlogs = header_reads = timestamp_reads = head_reads = 0
    near_slots = scanned_slots = 0
    while from_block <= confirmed:
        behind = confirmed - from_block
        in_catchup = behind > NEAR_HEAD_BEHIND
        outer = batch if in_catchup else NEAR_HEAD_BATCH
        to = min(confirmed, from_block + outer - 1)
        span = to - from_block + 1
        windows += 1
        scanned_slots += span
        page_size = getlogs_cap if getlogs_cap else span
        pages = ceil_div(span, page_size)
        kinds = catchup_kinds if in_catchup else near_kinds
        getlogs += pages * kinds * RECONCILE
        header_reads += span if span <= 64 else HEADER_READS_PER_WINDOW
        head_reads += 1
        if in_catchup:
            catchup_windows += 1
            timestamp_reads += 2
            batch = min(CATCHUP_BATCH_CAP, batch + batch // 2)
        else:
            near_windows += 1
            near_slots += span
            timestamp_reads += span
        if to >= confirmed:
            break
        from_block = to - OVERLAP_RESUME_DELTA
        if windows > 500_000:
            raise RuntimeError("catch-up simulation did not terminate")
    return {
        "windows": windows,
        "catchup_windows": catchup_windows,
        "near_windows": near_windows,
        "getlogs": getlogs,
        "header_reads": header_reads,
        "timestamp_reads": timestamp_reads,
        "head_reads": head_reads,
        "scanned_slots": scanned_slots,
        "near_slots": near_slots,
    }


def catchup_cu(sim: dict[str, int], extra_tx: int = 0, receipts: int = 0) -> int:
    return (
        sim["getlogs"] * GETLOGS_CU
        + (sim["header_reads"] + sim["timestamp_reads"] + sim["head_reads"] + extra_tx + receipts) * HEADER_CU
    )


def reconstruct_accepted_catchup(confirmed: int = CONFIRMED_HEAD) -> dict[str, Any]:
    v2 = simulate_live_catchup(V2_RESUME, confirmed, 10, 1, 2)
    v4 = simulate_live_catchup(V4_RESUME, confirmed, 10, 1, 1)
    v2_cu = catchup_cu(v2)
    v4_cu = catchup_cu(v4, extra_tx=v4["near_slots"], receipts=1)
    return {
        "v2": v2,
        "v4": v4,
        "v2_cu": v2_cu,
        "v4_cu": v4_cu,
        "combined_cu": v2_cu + v4_cu,
        "accepted_combined_cu": ACCEPTED_LIVE_CATCHUP_CU,
        "reconstruction_delta_cu": (v2_cu + v4_cu) - ACCEPTED_LIVE_CATCHUP_CU,
        "note": (
            "V4 accepted getLogs 6,930,163 matches a single combined Initialize+Swap "
            "query kind, not two separate getLogs. Reconstruction is +120 CU versus "
            "the accepted 859,427,280 because V4 getLogs reconstruct as 6,930,165."
        ),
    }


def range_scenario(getlogs_cap: int | None, confirmed: int = CONFIRMED_HEAD) -> dict[str, Any]:
    v2 = simulate_live_catchup(V2_RESUME, confirmed, getlogs_cap, 1, 2)
    v4 = simulate_live_catchup(V4_RESUME, confirmed, getlogs_cap, 1, 1)
    cu = catchup_cu(v2) + catchup_cu(v4, extra_tx=v4["near_slots"], receipts=1)
    return {
        "getlogs_cap": getlogs_cap,
        "cu": cu,
        "getlogs": v2["getlogs"] + v4["getlogs"],
        "fits_alchemy_free_month": cu <= ALCHEMY_FREE_CU_MONTH,
        "hours_300": hours_at(cu, 300),
        "hours_1000": hours_at(cu, 1000),
        "hours_2000": hours_at(cu, 2000),
        "hours_10000": hours_at(cu, 10000),
        "payg_usd": round(payg_usd(cu), 2),
        "label": "estimate reconstructed from writer windowing; paid ranges unprobed",
    }


def staylive_models() -> dict[str, Any]:
    getlogs_cu_s = ACCEPTED_STAYLIVE_GETLOGS_CU_S
    full_cu_s = ACCEPTED_STAYLIVE_FULL_CU_S
    overhead_cu_s = full_cu_s - getlogs_cu_s
    scaled = {}
    # Stay-live uses the near-head batch of 200. A provider cap above 200 does
    # not reduce stay-live getLogs pages under current writer windowing.
    for cap in (10, 100, 200, 500, 1000, 2000):
        page = min(cap, NEAR_HEAD_BATCH)
        pages_per_day = BLOCKS_PER_DAY / page
        # Accepted 10-block stay-live getLogs uses 3 query kinds and 3x reconcile.
        getlogs_day = pages_per_day * 3 * RECONCILE
        cu_s = getlogs_day * GETLOGS_CU / SECONDS_PER_DAY
        scaled[str(cap)] = {
            "provider_cap": cap,
            "staylive_page_blocks": page,
            "getlogs_only_cu_s": round(cu_s, 5),
            "full_staylive_cu_s_if_overhead_unchanged": round(overhead_cu_s + cu_s, 5),
            "full_staylive_cu_month_if_overhead_unchanged": int(round((overhead_cu_s + cu_s) * SECONDS_PER_DAY * DAYS_PER_MONTH)),
        }
    paid_200_reconciled = overhead_cu_s + (BLOCKS_PER_DAY / 200 * 3 * RECONCILE * GETLOGS_CU / SECONDS_PER_DAY)
    return {
        "blocks_per_day": BLOCKS_PER_DAY,
        "getlogs_only_10block_cu_s": getlogs_cu_s,
        "getlogs_only_10block_cu_month": ACCEPTED_STAYLIVE_GETLOGS_CU_MONTH,
        "full_staylive_10block_cu_s": full_cu_s,
        "full_staylive_10block_cu_day": 71_471_400,
        "full_staylive_10block_cu_month": ACCEPTED_STAYLIVE_FULL_CU_MONTH,
        "overhead_cu_s": round(overhead_cu_s, 5),
        "accepted_paid_200_staylive_cu_s": ACCEPTED_PAID_200_STAYLIVE_CU_S,
        "reconciled_paid_200_full_staylive_cu_s": round(paid_200_reconciled, 5),
        "paid_200_reconciliation": (
            "Accepted 494.12 CU/s equals full 10-block stay-live overhead "
            f"{overhead_cu_s:.3f} plus 200-block getLogs-only "
            f"{(BLOCKS_PER_DAY / 200 * 3 * RECONCILE * GETLOGS_CU / SECONDS_PER_DAY):.5f}."
        ),
        "range_scaled": scaled,
        "fits_alchemy_free_300_cu_s": False,
        "fits_alchemy_free_30m_month": False,
        "every_block_header_cu_month": ACCEPTED_HYBRID_HEADER_CU_MONTH,
    }


def catalog_worst_case() -> dict[str, Any]:
    rows = []
    for venue, start in (("v2", V2_FACTORY_START), ("v4", V4_POOL_MANAGER_START)):
        span = CONFIRMED_HEAD - start + 1
        for cap in (10, 100, 200, 2000, 500_000):
            pages = ceil_div(span, cap)
            getlogs = pages * RECONCILE
            rows.append(
                {
                    "venue": venue,
                    "start": start,
                    "span": span,
                    "cap": cap,
                    "pages": pages,
                    "getlogs": getlogs,
                    "cu": getlogs * GETLOGS_CU,
                    "label": "worst case; history cursors absent; not a rebuild plan",
                }
            )
    return {"rows": rows}


def v2_trade_replay_worst_case() -> dict[str, Any]:
    live_gap = CONFIRMED_HEAD - V2_RESUME + 1
    pair_chunks_obsolete = math.ceil(OBSOLETE_V2_PAIR_COUNT / 40)  # 1120
    pair_chunks_current = math.ceil(CURRENT_V2_PAIRS / 40)  # 13
    def cu_for(gap: int, chunks: int, event_batch: int, cap: int) -> dict[str, int]:
        windows = ceil_div(gap, event_batch)
        pages_per_window = ceil_div(event_batch, cap)
        getlogs = windows * pages_per_window * chunks * RECONCILE
        return {"windows": windows, "getlogs": getlogs, "cu": getlogs * GETLOGS_CU}

    return {
        "label": "worst-case labels, not remaining-job measurements",
        "events_cursor": "absent",
        "historical_v2_event_rows": 0,
        "obsolete_44783_pair_free_10block_live_gap": {
            **cu_for(live_gap, pair_chunks_obsolete, 200, 10),
            "accepted_cu": 458_616_211_200,
            "note": "Accepted catch-up note used 44,783 pairs. Current catalog is 498.",
        },
        "current_498_pair_free_10block_live_gap": cu_for(live_gap, pair_chunks_current, 200, 10),
        "current_498_pair_assumed_200block_live_gap": cu_for(live_gap, pair_chunks_current, 200, 200),
        "topic_scan_alternative": (
            "If topic scan is later proven complete, V2 trade replay can avoid "
            "per-chunk address filters. Topic-scan completeness is unproven."
        ),
    }


def liquidity_and_metrics() -> dict[str, Any]:
    one_call_per_market = CURRENT_V2_PAIRS + CURRENT_V4_POOLS
    v2_reserves_plus_v4_slot0_and_liquidity = CURRENT_V2_PAIRS + CURRENT_V4_POOLS * 2
    return {
        "liquidity_snapshot_rows": 0,
        "v2_reserves_null": CURRENT_V2_PAIRS,
        "v4_liquidity_usd_null": CURRENT_V4_POOLS,
        "one_shot_catalog_eth_call_cu": one_call_per_market * CALL_CU,
        "catalog_snapshot_v2_reserves_v4_slot0_liquidity_cu": (
            v2_reserves_plus_v4_slot0_and_liquidity * CALL_CU
        ),
        "candles": "retained only 2026-11-23/24",
        "v2_metric_buckets": 241,
        "v4_metric_buckets": 0,
        "label": (
            "41,680 CU is a one-call-per-market lower bound. "
            "73,400 CU is V2 getReserves plus V4 getSlot0 and getLiquidity. "
            "Historical rebuild unmeasured."
        ),
    }


def contract_identification() -> dict[str, Any]:
    daily = SEARCH_LOOKUPS_PER_DAY * SEARCH_LOOKUP_CU
    return {
        "assumed_lookups_per_day": SEARCH_LOOKUPS_PER_DAY,
        "cu_per_lookup": SEARCH_LOOKUP_CU,
        "cu_per_day": daily,
        "cu_per_month": daily * DAYS_PER_MONTH,
        "methods": ["eth_chainId", "eth_blockNumber", "eth_getCode", "eth_call"],
        "label": "assumption from alchemy-catchup-budget.ts SEARCH_LOOKUPS_PER_DAY; not a measured production rate",
        "isolation": "read-path identification; must not share trading send quota",
    }


def user_facing_and_trading() -> dict[str, Any]:
    return {
        "research_graph_passport_portfolio": {
            "primary_source": "canonical PostgreSQL read path",
            "chain_rpc": "not required for ordinary reads if coverage is complete",
            "freshness_depends_on": "writer catch-up and stay-live; currently writer unstarted",
            "label": "product requirement; live user traffic unmeasured",
        },
        "trading_autopilot_agents": {
            "isolation": "trading quota domain separate from discovery",
            "uniswap_api_rps": UNISWAP_RPS,
            "uniswap_role": "optional trading API, not discovery infrastructure",
            "discovery_rpc_must_not_inherit": ["ROBINHOOD_MAINNET_RPC_URL", "PAIRFI_LIVE_RPC_URL", "public Robinhood RPC"],
            "label": "planned product workload; production trading not claimed",
        },
    }


def provider_native_coverage() -> dict[str, Any]:
    pinax_blocks_if_all_processing = PINAX_FREE_USD / (PINAX_USD_PER_M_BLOCKS / 1_000_000)
    graph_days = GRAPH_FREE_BLOCKS / BLOCKS_PER_DAY
    return {
        "alchemy_free": {
            "unit": "compute-units",
            "monthly": ALCHEMY_FREE_CU_MONTH,
            "getlogs_if_all_cu_spent_on_getlogs": ALCHEMY_FREE_CU_MONTH // GETLOGS_CU,
            "guaranteed": True,
            "live_capabilities": "previously bounded-validated dedicated discovery RPC; Free 10-block and 300 CU/s remain writer defaults",
        },
        "drpc_free": {
            "unit": "compute-units",
            "monthly": DRPC_FREE_CU,
            "guaranteed": False,
            "reason": "cutoff and method capabilities unconfirmed",
        },
        "validation_cloud_free": {
            "unit": "compute-units",
            "monthly": VALIDATION_CLOUD_FREE_CU,
            "documented_getlogs_cu": VALIDATION_CLOUD_GETLOGS_CU,
            "getlogs_if_all_cu_spent_on_getlogs": VALIDATION_CLOUD_FREE_CU // VALIDATION_CLOUD_GETLOGS_CU,
            "guaranteed": False,
            "reason": "cutoff and method capabilities unconfirmed",
        },
        "chainstack_free": {
            "unit": "request-units",
            "monthly": CHAINSTACK_FREE_RU,
            "extra_usage": "disabled",
            "archive": "full node; archive paid Growth",
            "guaranteed": "limited documented Developer allocation; 100-block getLogs and 25 RPS still need confirmation",
        },
        "graph_free": {
            "unit": "processed-blocks",
            "monthly_blocks": GRAPH_FREE_BLOCKS,
            "monthly_egress_bytes": GRAPH_FREE_EGRESS_BYTES,
            "days_of_chain_at_561k": round(graph_days, 2),
            "days_if_0_1s_blocks": round(GRAPH_FREE_BLOCKS / (SECONDS_PER_DAY / 0.1), 2),
            "share_of_monthly_chain_growth": round(GRAPH_FREE_BLOCKS / BLOCKS_PER_MONTH, 4),
            "guaranteed": "documented Free plan; live stream unverified; processing multipliers unverified",
        },
        "pinax_free": {
            "unit": "usd-shared",
            "monthly_usd": PINAX_FREE_USD,
            "blocks_if_all_usd_on_processing_egress_ignored": int(pinax_blocks_if_all_processing),
            "rpc_requests_if_all_usd_on_rpc": int(PINAX_FREE_USD / (PINAX_USD_PER_M_RPC / 1_000_000)),
            "guaranteed": False,
            "reason": "fixture adapters only; live RPC/Substreams unverified",
        },
        "quicknode": {"guaranteed": False, "reason": "remaining credits, expiry, hard limits unconfirmed"},
        "goldsky": {"guaranteed": False, "reason": "expiry and consumption limits unconfirmed; starter cannot run Raw Blocks + Raw Logs together"},
        "uniswap": {"unit": "requests-per-second", "rps": UNISWAP_RPS, "role": "optional trading only"},
    }


def alchemy_runway() -> dict[str, Any]:
    stay_usd = payg_usd(ACCEPTED_STAYLIVE_FULL_CU_MONTH)
    stay_faq = payg_faq_usd(ACCEPTED_STAYLIVE_FULL_CU_MONTH)
    catchup_usd = payg_usd(ACCEPTED_LIVE_CATCHUP_CU)
    paid_catchup_usd = payg_usd(ACCEPTED_PAID_2000_CATCHUP_CU)
    scenarios = []
    for credits in (5_000, 10_000):
        for months in (6, 12):
            monthly_budget = credits / months
            scenarios.append(
                {
                    "credits_usd": credits,
                    "support_months": months,
                    "monthly_credit_budget_usd": round(monthly_budget, 2),
                    "covers_10block_staylive_payg": monthly_budget >= stay_usd,
                    "staylive_months_if_all_credits_on_staylive": round(credits / stay_usd, 2),
                    "status": "hypothetical credits; not granted",
                }
            )
    throughput = []
    for cu_s in (300, 1000, 2000, 10000):
        throughput.append(
            {
                "cu_s": cu_s,
                "hours_free_10block_catchup": round(hours_at(ACCEPTED_LIVE_CATCHUP_CU, cu_s), 2),
                "hours_assumed_2000_catchup": round(hours_at(ACCEPTED_PAID_2000_CATCHUP_CU, cu_s), 2),
                "monthly_cu_if_saturated": int(cu_s * SECONDS_PER_DAY * DAYS_PER_MONTH),
                "staylive_headroom_cu_s": round(cu_s - ACCEPTED_STAYLIVE_FULL_CU_S, 2),
            }
        )
    return {
        "credits_granted": False,
        "ledger_status": "previous ledger recorded Alchemy startup credits as unavailable; this model prices hypothetical $5,000 and $10,000 scenarios only",
        "staylive_payg_usd_month": round(stay_usd, 2),
        "staylive_faq_usd_month": round(stay_faq, 2),
        "catchup_10block_payg_usd": round(catchup_usd, 2),
        "catchup_2000_payg_usd": round(paid_catchup_usd, 2),
        "free_month_cannot_finish_catchup": True,
        "credit_scenarios": scenarios,
        "throughput_scenarios": throughput,
        "six_month_staylive_payg_usd": round(6 * stay_usd, 2),
        "twelve_month_staylive_payg_usd": round(12 * stay_usd, 2),
        "note": "CU/s changes duration, not the CU bill of a fixed job. Credit runway is a CU and dollar question.",
    }


def paid_expansion() -> dict[str, Any]:
    stay_month = ACCEPTED_STAYLIVE_FULL_CU_MONTH
    rows = []
    for budget in (50, 100, 250, 500):
        # Alchemy PAYG CU purchasable: invert tiered price.
        if budget <= 150:
            alchemy_cu = int(budget / PAYG_TIER1_USD_PER_M * 1_000_000)
        else:
            alchemy_cu = PAYG_TIER1_CU + int((budget - 150) / PAYG_TIER2_USD_PER_M * 1_000_000)
        pinax_pro_blocks = int(PINAX_PRO_INCLUDED_USD / (PINAX_USD_PER_M_BLOCKS / 1_000_000)) if budget >= PINAX_PRO_USD else 0
        rows.append(
            {
                "budget_usd_month": budget,
                "alchemy_payg_cu": alchemy_cu,
                "alchemy_covers_10block_staylive": alchemy_cu >= stay_month,
                "pinax_pro_available": budget >= PINAX_PRO_USD,
                "pinax_pro_blocks_if_all_included_on_processing": pinax_pro_blocks,
                "chainstack_growth_archive_available": budget >= CHAINSTACK_GROWTH_USD,
                "graph_scaling_price": "unknown; not in repository evidence",
            }
        )
    return {
        "rows": rows,
        "staylive_10block_payg_usd": round(payg_usd(stay_month), 2),
        "first_paid_upgrade_if_funding": {
            "historical_extraction": "Pinax Pro $49 / $200 included, after live capability verification; Graph Scaling price unknown",
            "rpc_staylive": "No $50-$500 Alchemy PAYG budget covers 2.144B CU 10-block stay-live (~$980). Range lift plus overhead reduction is required before a sub-$500 RPC stay-live budget is plausible.",
            "archive_verification": "Chainstack Growth $49 documented for archive; live archive still unprobed",
            "purchases_authorized": False,
        },
    }


def growth_sensitivity() -> dict[str, Any]:
    days = 2  # inventory 2026-12-23 to analysis 2026-12-25
    growth = days * BLOCKS_PER_DAY
    grown_head = CONFIRMED_HEAD + growth
    free = range_scenario(10, grown_head)
    paid = range_scenario(2000, grown_head)
    return {
        "label": "MODEL GROWTH, not an observed 2026-12-25 head",
        "days_since_inventory": days,
        "assumed_growth_blocks": growth,
        "modeled_confirmed_head": grown_head,
        "accepted_snapshot_unchanged": {
            "finalized_head": FINALIZED_HEAD,
            "confirmed_head": CONFIRMED_HEAD,
            "live_catchup_cu": ACCEPTED_LIVE_CATCHUP_CU,
        },
        "sensitivity_10block_cu": free["cu"],
        "sensitivity_2000block_cu": paid["cu"],
    }


def workloads() -> list[dict[str, Any]]:
    v2_span = CONFIRMED_HEAD - V2_RESUME + 1
    v4_span = CONFIRMED_HEAD - V4_RESUME + 1
    history_span = CONFIRMED_HEAD - V2_FACTORY_START + 1
    return [
        {
            "id": 1,
            "name": "Existing historical backlog",
            "class": "immediate",
            "v2_span": v2_span,
            "v4_span": v4_span,
            "alchemy_cu_free_10block": ACCEPTED_LIVE_CATCHUP_CU,
            "alchemy_cu_assumed_2000": ACCEPTED_PAID_2000_CATCHUP_CU,
            "evidence": "accepted offline recalculation at confirmed head 144795048; inventory 2026-12-23",
        },
        {
            "id": 2,
            "name": "Complete protocol history from verified deployment starts",
            "class": "immediate coverage gap; product requirement for completeness",
            "v2_start": V2_FACTORY_START,
            "v4_start": V4_POOL_MANAGER_START,
            "v3_start": None,
            "span_from_8928": history_span,
            "processed_blocks_if_one_shared_pass": history_span,
            "evidence": "starts proven; pre-121266000 coverage unproven in database",
        },
        {
            "id": 3,
            "name": "Continuous near-head indexing",
            "class": "immediate once writer activation is separately approved",
            "cu_s": ACCEPTED_STAYLIVE_FULL_CU_S,
            "cu_month": ACCEPTED_STAYLIVE_FULL_CU_MONTH,
            "evidence": "offline stay-live model; independent of obsolete 122.05M head",
        },
        {
            "id": 4,
            "name": "Canonical block/header verification",
            "class": "immediate integrity requirement",
            "every_block_header_cu_month": ACCEPTED_HYBRID_HEADER_CU_MONTH,
            "stored_canonical_rows": 219_026,
            "evidence": "inventory sparse CanonicalBlock sample; parent-link walk skipped",
        },
        {
            "id": 5,
            "name": "Uniswap V2/V3/V4 market discovery and event ingestion",
            "class": "immediate for V2/V4 discovery; V3 planned/off",
            "catalog": {"v2": CURRENT_V2_PAIRS, "v3": 0, "v4": CURRENT_V4_POOLS},
            "v3_cost": "unknown; start block unproven; not estimated",
            "evidence": "inventory catalog counts; live catch-up does not complete V2 trades",
        },
        {
            "id": 6,
            "name": "Historical replay and recovery gaps",
            "class": "immediate gaps",
            "v2_events_cursor": "absent",
            "v4_retention_gap_after": V4_RETAINED_SWAP_STOP,
            "v4_unretained_later_swaps": V4_UNRETAINED_LATER_SWAPS,
            "uncovered_prefixes": {"v2": V2_UNCOVERED_PREFIX, "v4": V4_UNCOVERED_PREFIX},
            "evidence": "inventory; remaining V2 trade work unmeasured",
        },
        {
            "id": 7,
            "name": "Liquidity, prices, candles and market metrics",
            "class": "immediate rebuild; planned continuous metrics",
            "one_shot_eth_call_cu": (CURRENT_V2_PAIRS + CURRENT_V4_POOLS) * CALL_CU,
            "catalog_snapshot_v2_reserves_v4_slot0_liquidity_cu": (
                CURRENT_V2_PAIRS + CURRENT_V4_POOLS * 2
            )
            * CALL_CU,
            "evidence": "snapshots empty; candles only 2026-11-23/24",
        },
        {
            "id": 8,
            "name": "Contract-address identification",
            "class": "planned/read-path",
            "model": contract_identification(),
        },
        {
            "id": 9,
            "name": "User-facing research, Graph, Passport and portfolio",
            "class": "planned product",
            "model": user_facing_and_trading()["research_graph_passport_portfolio"],
        },
        {
            "id": 10,
            "name": "Isolated trading, autopilot and agent RPC",
            "class": "planned product; isolated from discovery",
            "model": user_facing_and_trading()["trading_autopilot_agents"],
        },
    ]


def build_report() -> dict[str, Any]:
    reconstruction = reconstruct_accepted_catchup()
    paid_2000 = range_scenario(2000)
    return {
        "meta": {
            "analysis_date": ANALYSIS_DATE,
            "inventory_date": INVENTORY_DATE,
            "baseline": BASELINE,
            "finalized_head": FINALIZED_HEAD,
            "confirmed_head": CONFIRMED_HEAD,
            "head_is_current_live_observation": False,
            "obsolete_head_not_used": OBSOLETE_HEAD,
            "obsolete_pair_count_not_used_as_current": OBSOLETE_V2_PAIR_COUNT,
            "current_v2_pair_count": CURRENT_V2_PAIRS,
            "writer_started": False,
            "live_provider_requests": False,
        },
        "reconstruction": reconstruction,
        "range_scenarios": [range_scenario(cap) for cap in (10, 100, 200, 500, 1000, 2000, 10000, None)],
        "accepted_paid_2000_cu": ACCEPTED_PAID_2000_CATCHUP_CU,
        "reconstructed_paid_2000_cu": paid_2000["cu"],
        "staylive": staylive_models(),
        "catalog_worst_case": catalog_worst_case(),
        "v2_trade_replay_worst_case": v2_trade_replay_worst_case(),
        "liquidity_and_metrics": liquidity_and_metrics(),
        "contract_identification": contract_identification(),
        "user_facing_and_trading": user_facing_and_trading(),
        "providers": provider_native_coverage(),
        "alchemy_runway": alchemy_runway(),
        "paid_expansion": paid_expansion(),
        "growth_sensitivity": growth_sensitivity(),
        "workloads": workloads(),
        "zero_paid_coverage": {
            "can_finish_live_catchup_on_alchemy_free": False,
            "can_stay_live_on_alchemy_free": False,
            "graph_free_covers_monthly_chain_growth": False,
            "unverified_providers_excluded_from_guarantee": [
                "drpc",
                "validation-cloud",
                "pinax",
                "quicknode",
                "goldsky",
            ],
            "meaningful_zero_paid": (
                "Development, offline validation, bounded probes after approval, "
                "and slow incomplete historical slices. Not complete V2/V3/V4 history, "
                "not unrestricted stay-live indexing, not trading eligibility."
            ),
        },
    }


def main() -> None:
    report = build_report()
    out = Path(__file__).resolve().parent / "model-output.json"
    out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {out}")
    print("accepted_catchup", ACCEPTED_LIVE_CATCHUP_CU)
    print("reconstructed_catchup", report["reconstruction"]["combined_cu"])
    print("staylive_payg", report["alchemy_runway"]["staylive_payg_usd_month"])
    print("zero_paid_staylive", report["zero_paid_coverage"]["can_stay_live_on_alchemy_free"])


if __name__ == "__main__":
    main()
