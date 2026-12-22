/**
 * Deterministic Alchemy Free request and CU model for Discovery catch-up.
 * Counts come from the recorded checkpoints and the writer request pattern.
 * This module does not open a socket.
 */
import { estimateRpcCalls } from "./adaptive-logs";
import {
  ALCHEMY_CU_COST,
  ALCHEMY_FREE_CU_PER_MONTH,
  ALCHEMY_FREE_CU_PER_SECOND,
  ALCHEMY_FREE_GETLOGS_BLOCKS,
} from "./writer-rpc";

export const ALCHEMY_RECONCILE_GETLOGS_MULTIPLIER = 3;
export const RECORDED_DISCOVERY_HEAD = 122_049_283n;
export const RECORDED_DISCOVERY_CONFIRMATIONS = 8n;
export const RECORDED_V2_LAST_BLOCK = 122_046_236n;
export const RECORDED_V4_LAST_BLOCK = 121_787_235n;
export const RECORDED_V2_PAIR_COUNT = 44_783;
export const V2_PAIR_LOG_CHUNK = 40;
export const ROBINHOOD_BLOCKS_PER_DAY = 561_000;
export const SEARCH_LOOKUP_CU =
  ALCHEMY_CU_COST.eth_chainId +
  ALCHEMY_CU_COST.eth_blockNumber +
  20 +
  ALCHEMY_CU_COST.eth_call * 3;
export const SEARCH_LOOKUPS_PER_DAY = 200;
export const RETRY_HEADROOM_RATIO = 0.1;
export const OPERATIONAL_HEADROOM_RATIO = 0.15;

export type CatchUpBudgetInput = {
  head?: bigint;
  confirmations?: bigint;
  v2LastBlock?: bigint;
  v4LastBlock?: bigint;
  v2PairCount?: number;
  pairChunk?: number;
  getLogsBlocks?: bigint;
  reconcileMultiplier?: number;
  v2TopicScan?: boolean;
};

export type VenueCatchUpPlan = {
  lastBlock: bigint;
  resumeFrom: bigint;
  confirmedHead: bigint;
  span: bigint;
  tenBlockChunks: number;
};

export type CatchUpBudget = {
  confirmedHead: bigint;
  v2: VenueCatchUpPlan;
  v4: VenueCatchUpPlan;
  v2PairChunks: number;
  v2PairQueriesPerChunk: number;
  reconcileMultiplier: number;
  v4GetLogs: number;
  v2FactoryGetLogs: number;
  v2PairGetLogs: number;
  catchUpGetLogs: number;
  catchUpGetLogsCu: number;
  catchUpHeaderReads: number;
  catchUpHeaderCu: number;
  catchUpBlockNumberReads: number;
  catchUpBlockNumberCu: number;
  catchUpCu: number;
  catchUpSeconds: number;
  ongoingDailyGetLogs: number;
  ongoingDailyCu: number;
  searchDailyCu: number;
  retryHeadroomCu: number;
  operationalHeadroomCu: number;
  monthCuWithHeadroom: number;
  monthlyAllowance: number;
  fitsMonthlyAllowance: boolean;
  liveCuPerSecond: number;
  liveFitsCuPerSecond: boolean;
};

function venuePlan(lastBlock: bigint, confirmedHead: bigint, confirmations: bigint, getLogsBlocks: bigint): VenueCatchUpPlan {
  const resumeFrom = lastBlock - confirmations + 1n;
  const span = confirmedHead >= resumeFrom ? confirmedHead - resumeFrom + 1n : 0n;
  return {
    lastBlock,
    resumeFrom,
    confirmedHead,
    span,
    tenBlockChunks: estimateRpcCalls(span, getLogsBlocks),
  };
}

function headerReadsForSpan(span: bigint, outerWindow: bigint): number {
  if (span <= 0n) return 0;
  const windows = estimateRpcCalls(span, outerWindow);
  if (span <= 64n) return Number(span);
  return windows * 65;
}

export function planAlchemyFreeCatchUp(input: CatchUpBudgetInput = {}): CatchUpBudget {
  const head = input.head ?? RECORDED_DISCOVERY_HEAD;
  const confirmations = input.confirmations ?? RECORDED_DISCOVERY_CONFIRMATIONS;
  const confirmedHead = head > confirmations ? head - confirmations : 0n;
  const getLogsBlocks = input.getLogsBlocks ?? ALCHEMY_FREE_GETLOGS_BLOCKS;
  const reconcileMultiplier = input.reconcileMultiplier ?? ALCHEMY_RECONCILE_GETLOGS_MULTIPLIER;
  const pairChunk = input.pairChunk ?? V2_PAIR_LOG_CHUNK;
  const v2PairCount = input.v2PairCount ?? RECORDED_V2_PAIR_COUNT;
  const v2TopicScan = input.v2TopicScan ?? true;
  const v2 = venuePlan(input.v2LastBlock ?? RECORDED_V2_LAST_BLOCK, confirmedHead, confirmations, getLogsBlocks);
  const v4 = venuePlan(input.v4LastBlock ?? RECORDED_V4_LAST_BLOCK, confirmedHead, confirmations, getLogsBlocks);
  const v2PairChunks = Math.ceil(v2PairCount / pairChunk);
  const v2PairQueriesPerChunk = v2TopicScan ? 1 : v2PairChunks;
  const v4GetLogs = v4.tenBlockChunks * reconcileMultiplier;
  const v2FactoryGetLogs = v2.tenBlockChunks * reconcileMultiplier;
  const v2PairGetLogs = v2.tenBlockChunks * v2PairQueriesPerChunk * reconcileMultiplier;
  const catchUpGetLogs = v4GetLogs + v2FactoryGetLogs + v2PairGetLogs;
  const catchUpGetLogsCu = catchUpGetLogs * ALCHEMY_CU_COST.eth_getLogs;
  const v4Outer = 800n;
  const v2Outer = 200n;
  const billedHeaderReads = headerReadsForSpan(v4.span, v4Outer) + headerReadsForSpan(v2.span, v2Outer);
  const catchUpHeaderCu = billedHeaderReads * ALCHEMY_CU_COST.eth_getBlockByNumber;
  const catchUpBlockNumberReads = estimateRpcCalls(v4.span, v4Outer) + estimateRpcCalls(v2.span, v2Outer) + 2;
  const catchUpBlockNumberCu = catchUpBlockNumberReads * ALCHEMY_CU_COST.eth_blockNumber;
  const catchUpCu = catchUpGetLogsCu + catchUpHeaderCu + catchUpBlockNumberCu;
  const catchUpSeconds = catchUpCu / ALCHEMY_FREE_CU_PER_SECOND;
  const liveWindowsPerDay = ROBINHOOD_BLOCKS_PER_DAY / Number(getLogsBlocks);
  const ongoingDailyGetLogs = Math.ceil(liveWindowsPerDay * 3 * reconcileMultiplier);
  const ongoingDailyHeaderCu = Math.ceil((ROBINHOOD_BLOCKS_PER_DAY / 200) * 2 * 65 * ALCHEMY_CU_COST.eth_getBlockByNumber);
  const ongoingDailyCu = ongoingDailyGetLogs * ALCHEMY_CU_COST.eth_getLogs + ongoingDailyHeaderCu;
  const searchDailyCu = SEARCH_LOOKUPS_PER_DAY * SEARCH_LOOKUP_CU;
  const retryHeadroomCu = Math.ceil((catchUpCu + ongoingDailyCu) * RETRY_HEADROOM_RATIO);
  const operationalHeadroomCu = Math.ceil((catchUpCu + ongoingDailyCu + searchDailyCu) * OPERATIONAL_HEADROOM_RATIO);
  const monthCuWithHeadroom = catchUpCu + ongoingDailyCu + searchDailyCu + retryHeadroomCu + operationalHeadroomCu;
  const liveCuPerSecond = ongoingDailyCu / 86_400;
  return {
    confirmedHead,
    v2,
    v4,
    v2PairChunks,
    v2PairQueriesPerChunk,
    reconcileMultiplier,
    v4GetLogs,
    v2FactoryGetLogs,
    v2PairGetLogs,
    catchUpGetLogs,
    catchUpGetLogsCu,
    catchUpHeaderReads: billedHeaderReads,
    catchUpHeaderCu,
    catchUpBlockNumberReads,
    catchUpBlockNumberCu,
    catchUpCu,
    catchUpSeconds,
    ongoingDailyGetLogs,
    ongoingDailyCu,
    searchDailyCu,
    retryHeadroomCu,
    operationalHeadroomCu,
    monthCuWithHeadroom,
    monthlyAllowance: ALCHEMY_FREE_CU_PER_MONTH,
    fitsMonthlyAllowance: monthCuWithHeadroom <= ALCHEMY_FREE_CU_PER_MONTH,
    liveCuPerSecond,
    liveFitsCuPerSecond: liveCuPerSecond <= ALCHEMY_FREE_CU_PER_SECOND,
  };
}
