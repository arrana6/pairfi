import type { EvidenceRecord, Finding, WalletObservation } from "./types";
import { parseNonNegativeInteger } from "./decimal";
import { ROBINHOOD_V2_VENUE, ROBINHOOD_V4_VENUE } from "@/lib/discovery/constants";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;

export function defaultInfrastructureAddresses(): string[] {
  return [
    ROBINHOOD_V2_VENUE.router,
    ROBINHOOD_V4_VENUE.universalRouter,
    ROBINHOOD_V4_VENUE.poolManager,
    ROBINHOOD_V4_VENUE.positionManager,
    ROBINHOOD_V4_VENUE.permit2,
  ].map((address) => address.toLowerCase());
}

export function investigateWallets(observation: WalletObservation | null): { evidence: EvidenceRecord[]; findings: Finding[] } {
  if (!observation || observation.flows.length === 0) {
    return {
      evidence: [],
      findings: [
        {
          id: "wallet:unavailable",
          status: "UNAVAILABLE",
          classification: "unavailable",
          kind: "wallet-attribution",
          statement: "No wallet flows with reliable attribution were supplied.",
          evidenceIds: [],
          calculations: {},
          limitations: ["Router addresses are not treated as traders."],
        },
      ],
    };
  }
  const infrastructure = new Set([...defaultInfrastructureAddresses(), ...observation.infrastructure.map((address) => address.toLowerCase())]);
  const evidence: EvidenceRecord[] = [];
  const attributed = new Set<string>();
  let attributedQuote = 0n;
  let withheld = 0;
  for (const flow of observation.flows) {
    const amount = parseNonNegativeInteger(flow.quoteAmountRaw);
    const trader = flow.trader?.toLowerCase() ?? null;
    const reliable =
      flow.attribution === "tx-from" &&
      trader !== null &&
      ADDRESS.test(trader) &&
      !infrastructure.has(trader) &&
      HASH.test(flow.txHash) &&
      HASH.test(flow.blockHash) &&
      amount !== null;
    const id = `wallet:${flow.txHash.toLowerCase()}:${flow.logIndex}`;
    if (!reliable || amount === null || trader === null) {
      withheld += 1;
      continue;
    }
    attributed.add(trader);
    attributedQuote += amount;
    evidence.push({
      id,
      category: "wallet-observation",
      market: observation.market,
      observedAtMs: 0,
      source: { chainId: observation.market.chainId, blockNumber: flow.blockNumber, blockHash: flow.blockHash, txHash: flow.txHash, logIndex: flow.logIndex, name: "tx-from" },
      description: "Transaction sender recorded separately from the swap router or event sender.",
      data: { trader, quoteAmountRaw: amount.toString() },
    });
  }
  if (attributed.size === 0) {
    return {
      evidence: [],
      findings: [
        {
          id: "wallet:unattributed",
          status: "UNAVAILABLE",
          classification: "unavailable",
          kind: "wallet-attribution",
          statement: `Wallet identity is unavailable for ${withheld} observed flow${withheld === 1 ? "" : "s"}.`,
          evidenceIds: [],
          calculations: { withheldFlows: withheld },
          limitations: ["An event sender or router is not an individual trader. No accumulation or coordination claim was made."],
        },
      ],
    };
  }
  const calcId = `calc:wallets:${observation.market.poolId.toLowerCase()}`;
  evidence.push({
    id: calcId,
    category: "deterministic-calculation",
    market: observation.market,
    observedAtMs: 0,
    source: { chainId: observation.market.chainId, name: "tx-from-count" },
    description: "Count of distinct transaction senders that are not known venue infrastructure.",
    data: { addresses: attributed.size, quoteAmountRaw: attributedQuote.toString(), withheldFlows: withheld },
  });
  return {
    evidence,
    findings: [
      {
        id: `${calcId}:finding`,
        status: "VERIFIED",
        classification: "calculation",
        kind: "wallet-attribution",
        statement: `${attributed.size} distinct transaction sender${attributed.size === 1 ? "" : "s"} can be attributed. ${withheld} flow${withheld === 1 ? "" : "s"} remain unattributed.`,
        evidenceIds: [calcId, ...evidence.filter((record) => record.category === "wallet-observation").map((record) => record.id)],
        calculations: { attributedAddresses: attributed.size, attributedQuoteRaw: attributedQuote.toString(), withheldFlows: withheld },
        limitations: [
          "A transaction sender can be a contract or intermediary.",
          "This count is not accumulation, coordination, or a privileged-trader claim.",
        ],
      },
    ],
  };
}
