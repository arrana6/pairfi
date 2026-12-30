import type { ChartObservation, EvidenceRecord, Finding } from "./types";
import { changeBps, formatScaled, parseNonNegativeInteger, parseScaled } from "./decimal";

const INTERVAL_MS = { "5m": 300_000, "1h": 3_600_000, "1d": 86_400_000 } as const;
const SCALE = 30;

function isqrt(value: bigint): bigint {
  if (value < 0n) throw new Error("Invalid scaled value");
  let x = value;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + value / x) / 2n;
  }
  return x;
}

function unavailable(observation: ChartObservation, statement: string): Finding {
  return {
    id: `chart:${observation.market.poolId.toLowerCase()}:${observation.windowStartMs}:unavailable`,
    status: "UNAVAILABLE",
    classification: "unavailable",
    kind: "price-window",
    statement,
    evidenceIds: [],
    calculations: {},
    limitations: ["No chart pattern or missing price was invented."],
  };
}

export function investigateChart(observation: ChartObservation | null): { evidence: EvidenceRecord[]; findings: Finding[] } {
  if (!observation) {
    return {
      evidence: [],
      findings: [
        {
          id: "chart:unavailable",
          status: "UNAVAILABLE",
          classification: "unavailable",
          kind: "price-window",
          statement: "Candle history was not supplied, so price action was not calculated.",
          evidenceIds: [],
          calculations: {},
          limitations: ["Indexed candles are required before a price window can be reported."],
        },
      ],
    };
  }
  if (observation.priceMeaning !== "quote-per-base") {
    return { evidence: [], findings: [unavailable(observation, "Candle prices are not quote-per-base, so the price window was withheld.")] };
  }
  if (observation.coverage === "unknown") {
    if (observation.bars.length === 0) {
      return { evidence: [], findings: [unavailable(observation, "Candle coverage is not proven, so the price window was withheld.")] };
    }
    const ordered = [...observation.bars].sort((a, b) => a.openTimeMs - b.openTimeMs);
    const evidence: EvidenceRecord[] = ordered.map((bar) => ({
      id: `candle:${observation.market.poolId.toLowerCase()}:${bar.interval}:${bar.openTimeMs}`,
      category: "candle",
      market: observation.market,
      observedAtMs: bar.openTimeMs,
      source: { chainId: observation.market.chainId, name: "DiscoveredCandle" },
      description: "Indexed candle observed. Its presence does not prove contiguous chain coverage.",
      data: { interval: bar.interval, open: bar.open, high: bar.high, low: bar.low, close: bar.close, txCount: bar.txCount },
    }));
    return {
      evidence,
      findings: [
        {
          id: `chart:${observation.market.poolId.toLowerCase()}:${observation.windowStartMs}:unproven`,
          status: "UNAVAILABLE",
          classification: "unavailable",
          kind: "price-window",
          statement: `${ordered.length} indexed ${observation.interval} candles were read. No return, volatility, or volume was calculated because coverage is unknown.`,
          evidenceIds: evidence.map((record) => record.id),
          calculations: { candles: ordered.length, firstOpenTimeMs: ordered[0]!.openTimeMs, lastOpenTimeMs: ordered[ordered.length - 1]!.openTimeMs },
          limitations: ["These candles are stored observations. A missing candle is not a chain gap, and this series was not marked complete."],
        },
      ],
    };
  }
  if (observation.coverage === "partial") {
    const step = INTERVAL_MS[observation.interval];
    const byTime = new Map(observation.bars.map((bar) => [bar.openTimeMs, bar]));
    const times: number[] = [];
    if ((observation.windowEndMs - observation.windowStartMs) % step === 0) {
      for (let time = observation.windowStartMs; time < observation.windowEndMs; time += step) times.push(time);
    }
    let startIndex = times.length;
    while (startIndex > 0 && byTime.has(times[startIndex - 1]!)) startIndex -= 1;
    if (startIndex === times.length) return { evidence: [], findings: [unavailable(observation, "The partial candle series has no contiguous verified span.")] };
    const spanStart = times[startIndex]!;
    const analyzed = investigateChart({
      ...observation,
      coverage: "complete",
      windowStartMs: spanStart,
      bars: times.slice(startIndex).map((time) => byTime.get(time)!),
    });
    return {
      ...analyzed,
      findings: analyzed.findings.map((finding) => ({
        ...finding,
        limitations: [...finding.limitations, `Only ${new Date(spanStart).toISOString()} through the window end is covered. Earlier candles are missing.`],
      })),
    };
  }
  if (observation.coverage !== "complete") {
    return { evidence: [], findings: [unavailable(observation, "Candle coverage is not complete, so the price window was withheld.")] };
  }
  const step = INTERVAL_MS[observation.interval];
  const span = observation.windowEndMs - observation.windowStartMs;
  if (span <= 0 || span % step !== 0) return { evidence: [], findings: [unavailable(observation, "The candle interval does not divide the requested window.")] };
  const expected = span / step;
  const ordered = [...observation.bars].sort((a, b) => a.openTimeMs - b.openTimeMs);
  if (ordered.length !== expected) return { evidence: [], findings: [unavailable(observation, "The candle series is missing one or more buckets.")] };
  const parsed = [];
  for (let index = 0; index < ordered.length; index += 1) {
    const bar = ordered[index]!;
    if (bar.openTimeMs !== observation.windowStartMs + index * step || bar.interval !== observation.interval) {
      return { evidence: [], findings: [unavailable(observation, "Candle buckets are not contiguous.")] };
    }
    const open = parseScaled(bar.open, SCALE);
    const high = parseScaled(bar.high, SCALE);
    const low = parseScaled(bar.low, SCALE);
    const close = parseScaled(bar.close, SCALE);
    if (open === null || high === null || low === null || close === null || open === 0n || high < low) {
      return { evidence: [], findings: [unavailable(observation, "A candle price is missing or invalid.")] };
    }
    if (high < open || high < close || low > open || low > close) {
      return { evidence: [], findings: [unavailable(observation, "A candle high or low disagrees with its open or close.")] };
    }
    parsed.push({ bar, open, high, low, close });
  }
  const first = parsed[0]!;
  const last = parsed[parsed.length - 1]!;
  let windowHigh = first.high;
  let windowLow = first.low;
  for (const bar of parsed) {
    if (bar.high > windowHigh) windowHigh = bar.high;
    if (bar.low < windowLow) windowLow = bar.low;
  }
  const evidence: EvidenceRecord[] = parsed.map((bar) => ({
    id: `candle:${observation.market.poolId.toLowerCase()}:${bar.bar.interval}:${bar.bar.openTimeMs}`,
    category: "candle",
    market: observation.market,
    observedAtMs: bar.bar.openTimeMs,
    source: { chainId: observation.market.chainId, name: "DiscoveredCandle" },
    description: "Indexed quote-per-base candle. This is not a named chart pattern.",
    data: {
      interval: bar.bar.interval,
      open: bar.bar.open,
      high: bar.bar.high,
      low: bar.bar.low,
      close: bar.bar.close,
      txCount: bar.bar.txCount,
    },
  }));
  const calcId = `calc:chart:${observation.market.poolId.toLowerCase()}:${observation.windowStartMs}`;
  const returnBps = changeBps(last.close, first.open);
  const rangeBps = changeBps(windowHigh - windowLow + first.open, first.open);
  evidence.push({
    id: calcId,
    category: "deterministic-calculation",
    market: observation.market,
    observedAtMs: observation.windowEndMs,
    source: { chainId: observation.market.chainId, name: "candle-window" },
    description: "Window open, close, high, and low from contiguous indexed candles",
    data: {
      open: formatScaled(first.open, SCALE),
      close: formatScaled(last.close, SCALE),
      high: formatScaled(windowHigh, SCALE),
      low: formatScaled(windowLow, SCALE),
      returnBps: returnBps === null ? null : returnBps.toString(),
      rangeBps: rangeBps === null ? null : rangeBps.toString(),
    },
  });
  const direction = last.close > first.open ? "above" : last.close < first.open ? "below" : "equal to";
  const returns: bigint[] = [];
  for (let index = 1; index < parsed.length; index += 1) {
    const basis = changeBps(parsed[index]!.close, parsed[index - 1]!.close);
    if (basis !== null) returns.push(basis);
  }
  const volatilityBps = returns.length >= 2 ? isqrt(returns.reduce((sum, value) => {
    const mean = returns.reduce((total, item) => total + item, 0n) / BigInt(returns.length);
    return sum + (value - mean) ** 2n;
  }, 0n) / BigInt(returns.length)) : null;
  const volumes = observation.bars.map((bar) => bar.volumeQuoteRaw ? parseNonNegativeInteger(bar.volumeQuoteRaw) : null);
  const volumeRaw = volumes.every((value) => value !== null) ? volumes.reduce((sum, value) => sum + (value ?? 0n), 0n) : null;
  const limitations = [
    "This is a calculated open-to-close comparison, not a forecast or a named chart pattern.",
    "Candle prices are quote-per-base indexer values, not dollars.",
    volumeRaw === null ? "Candle volume was not used because its stored unit is not an absolute quote-raw integer." : "Volume is the sum of absolute quote-raw candle amounts, not dollars.",
  ];
  return {
    evidence,
    findings: [
      {
        id: `${calcId}:price`,
        status: "VERIFIED",
        classification: "calculation",
        kind: "price-window",
        statement: `The window close is ${direction} the window open in quote-per-base candle prices. High ${formatScaled(windowHigh, SCALE)}, low ${formatScaled(windowLow, SCALE)}.${volatilityBps === null ? "" : ` Close-to-close volatility is ${volatilityBps.toString()} basis points.`}${volumeRaw === null ? "" : ` Quote-raw volume is ${volumeRaw.toString()}.`}`,
        evidenceIds: [calcId, ...evidence.filter((record) => record.category === "candle").map((record) => record.id)],
        calculations: {
          open: formatScaled(first.open, SCALE),
          close: formatScaled(last.close, SCALE),
          high: formatScaled(windowHigh, SCALE),
          low: formatScaled(windowLow, SCALE),
          returnBps: returnBps === null ? null : returnBps.toString(),
          rangeBps: rangeBps === null ? null : rangeBps.toString(),
          volatilityBps: volatilityBps === null ? null : volatilityBps.toString(),
          volumeQuoteRaw: volumeRaw === null ? null : volumeRaw.toString(),
        },
        limitations,
      },
    ],
  };
}
