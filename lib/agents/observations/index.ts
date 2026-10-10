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
import { createObservationApi } from "@/lib/agents/observations/service";
import { loadIntelligenceHistory } from "@/lib/intel/terminal/history";

export const agentObservations = createObservationApi(loadObservationCatalog, () => new Date(), loadIntelligenceHistory);
export const getMarketIntelligence = agentObservations.getMarketIntelligence;

export const listCandidateAssets = agentObservations.listCandidateAssets;
export const getAssetObservation = agentObservations.getAssetObservation;
export const getPoolObservations = agentObservations.getPoolObservations;
export const getWalletObservations = agentObservations.getWalletObservations;
export const getHolderTrend = agentObservations.getHolderTrend;
export const getTransferActivity = agentObservations.getTransferActivity;
export const getPairFiMarketState = agentObservations.getPairFiMarketState;
