import type { EvidenceRecord, Finding, LiquidityObservation, MarketKey } from "./types";
import { formatScaled, parseNonNegativeInteger } from "./decimal";

const HASH = /^0x[0-9a-fA-F]{64}$/;

function unavailable(id: string, statement: string, limitations: string[]): Finding {
  return {
    id,
    status: "UNAVAILABLE",
    classification: "unavailable",
    kind: "liquidity-units",
    statement,
    evidenceIds: [],
    calculations: {},
    limitations,
  };
}

export function investigateLiquidity(market: MarketKey, observations: LiquidityObservation[] | null): { evidence: EvidenceRecord[]; findings: Finding[] } {
  if (!observations || observations.length === 0) {
    return {
      evidence: [],
      findings: [unavailable("liquidity:unavailable", "No reserve or liquidity observation was supplied.", ["Pool depth was not estimated."])],
    };
  }
  const seen = new Map<string, string>();
  for (const observation of observations) {
    const key = `${observation.blockNumber}:${observation.source}`;
    const signature = JSON.stringify({
      reserveBaseRaw: observation.reserveBaseRaw ?? null,
      reserveQuoteRaw: observation.reserveQuoteRaw ?? null,
      liquidityUnits: observation.liquidityUnits ?? null,
      liquidityDelta: observation.liquidityDelta ?? null,
    });
    const previous = seen.get(key);
    if (previous && previous !== signature) {
      return {
        evidence: [],
        findings: [
          {
            id: `liquidity:contradiction:${observation.blockNumber}`,
            status: "WITHHELD",
            classification: "rejected",
            kind: "liquidity-reserves",
            statement: "Liquidity observations for the same block disagree, so neither value is reported.",
            evidenceIds: [],
            calculations: {},
            limitations: ["Contradictory reserve observations were withheld."],
          },
        ],
      };
    }
    seen.set(key, signature);
  }
  const evidence: EvidenceRecord[] = [];
  const findings: Finding[] = [];
  for (const observation of observations) {
    if (!HASH.test(observation.blockHash) || !Number.isSafeInteger(observation.blockNumber)) {
      findings.push(unavailable(`liquidity:invalid:${observation.blockNumber}`, "A liquidity observation is missing a canonical block reference.", ["The observation was not used."]));
      continue;
    }
    const id = `liquidity:${market.poolId.toLowerCase()}:${observation.blockNumber}:${observation.source}`;
    if (observation.source === "v4-liquidity-delta") {
      findings.push(
        unavailable(
          `${id}:delta`,
          "A V4 liquidity change was observed without an absolute liquidity position. Absolute pool value was not calculated.",
          ["A liquidity delta is not an absolute reserve or a dollar value."],
        ),
      );
      continue;
    }
    if (observation.venueId === "uniswap-v4" || observation.source === "v4-liquidity-units") {
      const units = observation.liquidityUnits ? parseNonNegativeInteger(observation.liquidityUnits) : null;
      if (units === null) {
        findings.push(unavailable(`${id}:units`, "V4 liquidity units were missing or invalid.", ["No dollar value was inferred."]));
        continue;
      }
      evidence.push({
        id,
        category: "liquidity-observation",
        market,
        observedAtMs: observation.timestampMs,
        source: { chainId: market.chainId, blockNumber: observation.blockNumber, blockHash: observation.blockHash, name: observation.source },
        description: "Observed concentrated-liquidity units. This is not total value locked.",
        data: { liquidityUnits: units.toString() },
      });
      findings.push({
        id: `${id}:finding`,
        status: "VERIFIED",
        classification: "onchain-fact",
        kind: "liquidity-units",
        statement: `Concentrated-liquidity units at block ${observation.blockNumber} are ${units.toString()}.`,
        evidenceIds: [id],
        calculations: { liquidityUnits: units.toString() },
        limitations: ["These units are not reserves, depth, or a dollar value."],
      });
      continue;
    }
    const base = observation.reserveBaseRaw ? parseNonNegativeInteger(observation.reserveBaseRaw) : null;
    const quote = observation.reserveQuoteRaw ? parseNonNegativeInteger(observation.reserveQuoteRaw) : null;
    if (base === null || quote === null || observation.baseDecimals == null || observation.quoteDecimals == null) {
      findings.push(unavailable(`${id}:reserves`, "V2 reserves were incomplete, so pool reserves were withheld.", ["Order-book depth was not inferred from missing reserves."]));
      continue;
    }
    evidence.push({
      id,
      category: "liquidity-observation",
      market,
      observedAtMs: observation.timestampMs,
      source: { chainId: market.chainId, blockNumber: observation.blockNumber, blockHash: observation.blockHash, name: "v2-sync" },
      description: "Observed V2 pool reserves at a sync. This is not order-book depth.",
      data: {
        reserveBase: formatScaled(base, observation.baseDecimals),
        reserveQuote: formatScaled(quote, observation.quoteDecimals),
      },
    });
    findings.push({
      id: `${id}:finding`,
      status: "VERIFIED",
      classification: "onchain-fact",
      kind: "liquidity-reserves",
      statement: `V2 reserves at block ${observation.blockNumber} are ${formatScaled(base, observation.baseDecimals)} base and ${formatScaled(quote, observation.quoteDecimals)} quote.`,
      evidenceIds: [id],
      calculations: { reserveBaseRaw: base.toString(), reserveQuoteRaw: quote.toString() },
      limitations: ["Reserves are the pool balances observed at that sync, not executable depth at every size."],
    });
  }
  const change = quoteReserveChange(market, observations);
  if (change && change.evidenceIds.every((id) => evidence.some((record) => record.id === id))) findings.push(change);
  return { evidence, findings };
}

export function quoteReserveChange(market: MarketKey, observations: LiquidityObservation[]): Finding | null {
  const reserves = observations.filter((observation) => observation.source === "v2-sync" && observation.reserveQuoteRaw);
  if (reserves.length < 2) return null;
  const ordered = [...reserves].sort((a, b) => a.blockNumber - b.blockNumber);
  const older = ordered[0]!;
  const newer = ordered[ordered.length - 1]!;
  const olderQuote = older.reserveQuoteRaw ? parseNonNegativeInteger(older.reserveQuoteRaw) : null;
  const newerQuote = newer.reserveQuoteRaw ? parseNonNegativeInteger(newer.reserveQuoteRaw) : null;
  if (older.blockNumber === newer.blockNumber || olderQuote === null || newerQuote === null) return null;
  const olderId = `liquidity:${market.poolId.toLowerCase()}:${older.blockNumber}:v2-sync`;
  const newerId = `liquidity:${market.poolId.toLowerCase()}:${newer.blockNumber}:v2-sync`;
  return {
    id: `liquidity:${market.poolId.toLowerCase()}:reserve-change`,
    status: "VERIFIED",
    classification: "calculation",
    kind: "liquidity-reserves",
    statement: `Quote reserves changed by ${(newerQuote - olderQuote).toString()} raw units between block ${older.blockNumber} and block ${newer.blockNumber}.`,
    evidenceIds: [olderId, newerId],
    calculations: { olderQuoteRaw: olderQuote.toString(), newerQuoteRaw: newerQuote.toString(), changeRaw: (newerQuote - olderQuote).toString() },
    limitations: ["This is a change in observed pool reserves, not total value locked or executable depth."],
  };
}
