/**
 * Deterministic Alchemy Free request and CU model for Discovery catch-up.
 * Counts come from the recorded checkpoints and the writer request pattern.
 * This module does not open a socket.
 *
 * Frozen-head totals keep the recorded snapshot math. Moving-head totals add
 * chain growth during wall-clock catch-up, dual-venue indexing of that growth,
 * a second head read per window, V4 sender lookups, timestamp reads, retries,
 * and a 10k-cap fallback sensitivity. Topic-only eth_getLogs was not live-probed.
 */
import { CATCH_UP_BEHIND_BLOCKS, estimateRpcCalls } from "./adaptive-logs";
import { DISCOVERY_DEFAULT_BATCH_SIZE } from "./constants";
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
export const HEAD_READS_PER_WINDOW = 2;
export const V4_NEAR_HEAD_TX_LOOKUPS_PER_BLOCK = 1;
export const TOPIC_SCAN_LIVE_PROBED = false;
export const TOPIC_SCAN_EMPTY_PAGE_RESIDUAL_RISK =
  "Topic-only eth_getLogs was not live-probed. A provider that returns the same empty or incomplete page on the primary query and both reconcile halves would advance the checkpoint. Reconciliation still fails closed on disagreement, malformed payloads, and cap-sized pages.";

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

export type CapFallbackSensitivity = {
  v2PairChunks: number;
  tenBlockTopicGetLogs: number;
  addressChunkGetLogs: number;
  fallbackGetLogs: number;
  fallbackCu: number;
  allFrozenV2WindowsFallbackGetLogs: number;
  allFrozenV2WindowsFallbackCu: number;
};

export type MovingHeadBudget = {
  frozenCatchUpCu: number;
  frozenCatchUpSeconds: number;
  frozenCatchUpHours: number;
  growthBlocksDuringFrozenSnapshot: number;
  growthV2GetLogs: number;
  growthV4GetLogs: number;
  growthGetLogs: number;
  extraHeadReads: number;
  v4TxLookups: number;
  timestampReads: number;
  receiptReads: number;
  omittedFrozenLiveLoopCu: number;
  growthIndexCu: number;
  movingCatchUpCu: number;
  movingCatchUpSeconds: number;
  movingCatchUpHours: number;
  retryHeadroomCu: number;
  movingCatchUpCuWithRetry: number;
  stayLiveDailyCu: number;
  stayLiveCuPerSecond: number;
  stayLiveFitsCuPerSecond: boolean;
  stayLiveFitsMonthlyAllowance: boolean;
  frozenCatchUpFitsMonthlyAllowance: boolean;
  movingCatchUpFitsMonthlyAllowance: boolean;
  movingHeadConvergesAtFreeRate: boolean;
  paidUpgradeRequiredForFrozenCatchUp: boolean;
  paidUpgradeRequiredForMovingHeadCatchUp: boolean;
  paidUpgradeRequiredToStayLive: boolean;
  capFallback: CapFallbackSensitivity;
  topicScanLiveProbed: boolean;
  topicScanResidualRisk: string;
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

function reconciledPages(span: bigint, getLogsBlocks: bigint, queryKinds: number, reconcileMultiplier: number): number {
  return estimateRpcCalls(span, getLogsBlocks) * queryKinds * reconcileMultiplier;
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

export function planTenBlockCapFallback(input: CatchUpBudgetInput = {}): CapFallbackSensitivity {
  const frozen = planAlchemyFreeCatchUp(input);
  const pairChunk = input.pairChunk ?? V2_PAIR_LOG_CHUNK;
  const v2PairCount = input.v2PairCount ?? RECORDED_V2_PAIR_COUNT;
  const reconcileMultiplier = input.reconcileMultiplier ?? ALCHEMY_RECONCILE_GETLOGS_MULTIPLIER;
  const v2PairChunks = Math.ceil(v2PairCount / pairChunk);
  const tenBlockTopicGetLogs = reconcileMultiplier;
  const addressChunkGetLogs = v2PairChunks * reconcileMultiplier;
  const fallbackGetLogs = tenBlockTopicGetLogs + addressChunkGetLogs;
  const fallbackCu = fallbackGetLogs * ALCHEMY_CU_COST.eth_getLogs;
  const allFrozenV2WindowsFallbackGetLogs = frozen.v2.tenBlockChunks * fallbackGetLogs;
  return {
    v2PairChunks,
    tenBlockTopicGetLogs,
    addressChunkGetLogs,
    fallbackGetLogs,
    fallbackCu,
    allFrozenV2WindowsFallbackGetLogs,
    allFrozenV2WindowsFallbackCu: allFrozenV2WindowsFallbackGetLogs * ALCHEMY_CU_COST.eth_getLogs,
  };
}

function growthIndexCu(growth: bigint, input: CatchUpBudgetInput): {
  v2GetLogs: number;
  v4GetLogs: number;
  extraHeadReads: number;
  v4TxLookups: number;
  timestampReads: number;
  receiptReads: number;
  cu: number;
} {
  const getLogsBlocks = input.getLogsBlocks ?? ALCHEMY_FREE_GETLOGS_BLOCKS;
  const reconcileMultiplier = input.reconcileMultiplier ?? ALCHEMY_RECONCILE_GETLOGS_MULTIPLIER;
  const v2TopicScan = input.v2TopicScan ?? true;
  const pairChunk = input.pairChunk ?? V2_PAIR_LOG_CHUNK;
  const v2PairCount = input.v2PairCount ?? RECORDED_V2_PAIR_COUNT;
  const v2PairQueries = v2TopicScan ? 1 : Math.ceil(v2PairCount / pairChunk);
  const v2GetLogs = reconciledPages(growth, getLogsBlocks, 1, reconcileMultiplier) +
    estimateRpcCalls(growth, getLogsBlocks) * v2PairQueries * reconcileMultiplier;
  const v4Near = growth > CATCH_UP_BEHIND_BLOCKS ? CATCH_UP_BEHIND_BLOCKS : growth;
  const v4Catch = growth > v4Near ? growth - v4Near : 0n;
  const v4GetLogs = reconciledPages(v4Catch, getLogsBlocks, 1, reconcileMultiplier) +
    reconciledPages(v4Near, getLogsBlocks, 1, reconcileMultiplier);
  const v2Windows = estimateRpcCalls(growth, BigInt(DISCOVERY_DEFAULT_BATCH_SIZE));
  const v4CatchWindows = estimateRpcCalls(v4Catch, 800n);
  const v4NearWindows = estimateRpcCalls(v4Near, BigInt(DISCOVERY_DEFAULT_BATCH_SIZE));
  const extraHeadReads = (v2Windows + v4CatchWindows + v4NearWindows) * HEAD_READS_PER_WINDOW;
  const v4TxLookups = Number(v4Near) * V4_NEAR_HEAD_TX_LOOKUPS_PER_BLOCK;
  const timestampReads = Number(growth) + Number(v4Near);
  const receiptReads = 0;
  const headerReads = headerReadsForSpan(growth, BigInt(DISCOVERY_DEFAULT_BATCH_SIZE)) +
    headerReadsForSpan(v4Catch, 800n) +
    headerReadsForSpan(v4Near, BigInt(DISCOVERY_DEFAULT_BATCH_SIZE));
  const cu =
    (v2GetLogs + v4GetLogs) * ALCHEMY_CU_COST.eth_getLogs +
    extraHeadReads * ALCHEMY_CU_COST.eth_blockNumber +
    (headerReads + timestampReads) * ALCHEMY_CU_COST.eth_getBlockByNumber +
    v4TxLookups * ALCHEMY_CU_COST.eth_getTransactionByHash +
    receiptReads * ALCHEMY_CU_COST.eth_getBlockReceipts;
  return { v2GetLogs, v4GetLogs, extraHeadReads, v4TxLookups, timestampReads, receiptReads, cu };
}

function growthBlocksDuringSeconds(seconds: number): number {
  return Math.ceil(seconds * (ROBINHOOD_BLOCKS_PER_DAY / 86_400));
}

function omittedFrozenLiveLoopCu(frozen: CatchUpBudget): {
  extraHeadReads: number;
  v4TxLookups: number;
  timestampReads: number;
  cu: number;
} {
  const v2Windows = estimateRpcCalls(frozen.v2.span, BigInt(DISCOVERY_DEFAULT_BATCH_SIZE));
  const v4CatchSpan = frozen.v4.span > CATCH_UP_BEHIND_BLOCKS ? frozen.v4.span - CATCH_UP_BEHIND_BLOCKS : 0n;
  const v4NearSpan = frozen.v4.span > CATCH_UP_BEHIND_BLOCKS ? CATCH_UP_BEHIND_BLOCKS : frozen.v4.span;
  const v4Windows = estimateRpcCalls(v4CatchSpan, 800n) + estimateRpcCalls(v4NearSpan, BigInt(DISCOVERY_DEFAULT_BATCH_SIZE));
  const alreadyCounted = frozen.catchUpBlockNumberReads;
  const honestHeadReads = (v2Windows + v4Windows) * HEAD_READS_PER_WINDOW + 2;
  const extraHeadReads = Math.max(0, honestHeadReads - alreadyCounted);
  const v4TxLookups = Number(v4NearSpan) * V4_NEAR_HEAD_TX_LOOKUPS_PER_BLOCK;
  const timestampReads = Number(frozen.v2.span) + Number(v4NearSpan);
  const cu =
    extraHeadReads * ALCHEMY_CU_COST.eth_blockNumber +
    timestampReads * ALCHEMY_CU_COST.eth_getBlockByNumber +
    v4TxLookups * ALCHEMY_CU_COST.eth_getTransactionByHash;
  return { extraHeadReads, v4TxLookups, timestampReads, cu };
}

function stayLiveDailyCu(frozen: CatchUpBudget): number {
  const windows = Math.ceil(ROBINHOOD_BLOCKS_PER_DAY / DISCOVERY_DEFAULT_BATCH_SIZE);
  const headCu = windows * 2 * HEAD_READS_PER_WINDOW * ALCHEMY_CU_COST.eth_blockNumber;
  const timestampCu = ROBINHOOD_BLOCKS_PER_DAY * 2 * ALCHEMY_CU_COST.eth_getBlockByNumber;
  const txCu = ROBINHOOD_BLOCKS_PER_DAY * V4_NEAR_HEAD_TX_LOOKUPS_PER_BLOCK * ALCHEMY_CU_COST.eth_getTransactionByHash;
  return frozen.ongoingDailyCu + headCu + timestampCu + txCu;
}

export function planAlchemyFreeMovingHeadCatchUp(input: CatchUpBudgetInput = {}): MovingHeadBudget {
  const frozen = planAlchemyFreeCatchUp(input);
  const omitted = omittedFrozenLiveLoopCu(frozen);
  const growthBlocks = growthBlocksDuringSeconds(frozen.catchUpSeconds);
  const growthCost = growthIndexCu(BigInt(growthBlocks), input);
  const movingCu = frozen.catchUpCu + omitted.cu + growthCost.cu;
  const retryHeadroomCu = Math.ceil(movingCu * RETRY_HEADROOM_RATIO);
  const movingCatchUpCuWithRetry = movingCu + retryHeadroomCu;
  const liveDaily = stayLiveDailyCu(frozen);
  const liveCuPerSecond = liveDaily / 86_400;
  const capFallback = planTenBlockCapFallback(input);
  const frozenFits = frozen.catchUpCu <= ALCHEMY_FREE_CU_PER_MONTH;
  const stayLiveFitsMonthly = liveDaily <= ALCHEMY_FREE_CU_PER_MONTH;
  const stayLiveFitsRate = liveCuPerSecond <= ALCHEMY_FREE_CU_PER_SECOND;
  const movingHeadConvergesAtFreeRate = stayLiveFitsRate;
  const movingCatchUpSeconds = movingCatchUpCuWithRetry / ALCHEMY_FREE_CU_PER_SECOND;
  const movingFits = movingCatchUpCuWithRetry <= ALCHEMY_FREE_CU_PER_MONTH;
  return {
    frozenCatchUpCu: frozen.catchUpCu,
    frozenCatchUpSeconds: frozen.catchUpSeconds,
    frozenCatchUpHours: frozen.catchUpSeconds / 3600,
    growthBlocksDuringFrozenSnapshot: growthBlocks,
    growthV2GetLogs: growthCost.v2GetLogs,
    growthV4GetLogs: growthCost.v4GetLogs,
    growthGetLogs: growthCost.v2GetLogs + growthCost.v4GetLogs,
    extraHeadReads: omitted.extraHeadReads + growthCost.extraHeadReads,
    v4TxLookups: omitted.v4TxLookups + growthCost.v4TxLookups,
    timestampReads: omitted.timestampReads + growthCost.timestampReads,
    receiptReads: growthCost.receiptReads,
    omittedFrozenLiveLoopCu: omitted.cu,
    growthIndexCu: growthCost.cu,
    movingCatchUpCu: movingCu,
    movingCatchUpSeconds,
    movingCatchUpHours: movingCatchUpSeconds / 3600,
    retryHeadroomCu,
    movingCatchUpCuWithRetry,
    stayLiveDailyCu: liveDaily,
    stayLiveCuPerSecond: liveCuPerSecond,
    stayLiveFitsCuPerSecond: stayLiveFitsRate,
    stayLiveFitsMonthlyAllowance: stayLiveFitsMonthly,
    frozenCatchUpFitsMonthlyAllowance: frozenFits,
    movingCatchUpFitsMonthlyAllowance: movingFits && movingHeadConvergesAtFreeRate,
    movingHeadConvergesAtFreeRate,
    paidUpgradeRequiredForFrozenCatchUp: !frozenFits,
    paidUpgradeRequiredForMovingHeadCatchUp: !movingFits || !movingHeadConvergesAtFreeRate,
    paidUpgradeRequiredToStayLive: !stayLiveFitsMonthly || !stayLiveFitsRate,
    capFallback,
    topicScanLiveProbed: TOPIC_SCAN_LIVE_PROBED,
    topicScanResidualRisk: TOPIC_SCAN_EMPTY_PAGE_RESIDUAL_RISK,
  };
}
