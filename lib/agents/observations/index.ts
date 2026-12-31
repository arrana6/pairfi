/**
 * Chain observation boundary for Agents.
 * Read-only intelligence. It does not submit transactions or change public markets.
 */
export { OBSERVATION_SOURCE, WALLET_SIGNALS, AGENT_OBSERVATION_WINDOW } from "@/lib/agents/observations/types";
export type {
  AssetObservation,
  HolderTrend,
  ObservationCatalog,
  ObservationLoadInput,
  ObservationSourceType,
  PoolObservation,
  WalletSignal,
  WalletSignalRecord,
} from "@/lib/agents/observations/types";
export { createObservationApi } from "@/lib/agents/observations/service";
export { loadObservationCatalog } from "@/lib/agents/observations/catalog";
export { runTransferScan, TRANSFER_SCAN_MODE } from "@/lib/agents/observations/transfer-scan";
export { writeObservationSnapshots } from "@/lib/agents/observations/snapshots";

import { loadObservationCatalog } from "@/lib/agents/observations/catalog";
import { agentDiscoveryHistoryMode } from "@/lib/agents/observations/discovery-port";
import { createObservationApi } from "@/lib/agents/observations/service";
import { loadIntelligenceHistory } from "@/lib/intel/terminal/history";

/** Hosted observation history stays on Discovery HTTP. Local hosts may reuse the existing Discovery database history read. */
const loadAgentIntelligenceHistory: typeof loadIntelligenceHistory = (pool, now, previewHost) =>
  loadIntelligenceHistory(pool, now, previewHost, { discovery: agentDiscoveryHistoryMode() });

export const agentObservations = createObservationApi(loadObservationCatalog, () => new Date(), loadAgentIntelligenceHistory);
export const getMarketIntelligence = agentObservations.getMarketIntelligence;

export const listCandidateAssets = agentObservations.listCandidateAssets;
export const getAssetObservation = agentObservations.getAssetObservation;
export const getPoolObservations = agentObservations.getPoolObservations;
export const getWalletObservations = agentObservations.getWalletObservations;
export const getHolderTrend = agentObservations.getHolderTrend;
export const getTransferActivity = agentObservations.getTransferActivity;
export const getPairFiMarketState = agentObservations.getPairFiMarketState;
