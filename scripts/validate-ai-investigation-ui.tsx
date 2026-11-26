/**
 * UI contract for Analyze with PairFi AI. Fetch is local and refuses every URL the panel does not call.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import React from "react";
import { investigationWindowForChart, needsProofResume } from "../lib/terminal/ai-investigation";
import type { IntelligenceReport } from "../lib/intelligence/evidence/types";

const panelSource = readFileSync(new URL("../components/terminal/ai-investigation-panel.tsx", import.meta.url), "utf8");
assert.doesNotMatch(panelSource, /buy signal|sell signal|risk score|forecast/i);
assert.match(panelSource, /Analyze with PairFi AI/);
assert.match(panelSource, /\/api\/intelligence\/investigations/);
assert.match(panelSource, /globalThis\.fetch\(input, init\)/);
assert.doesNotMatch(panelSource, /fetchImpl = globalThis\.fetch,/);

assert.deepEqual(investigationWindowForChart(null), { windowMs: 5 * 60_000, label: "5m" });
assert.deepEqual(investigationWindowForChart("1h"), { windowMs: 60 * 60_000, label: "1h" });
const outside = investigationWindowForChart("1d");
assert.equal(outside.windowMs, null);

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://127.0.0.1/discovery/markets/4663/uniswap-v2/0x4dcc8e981e608510d576744f137b93b65affe7dd" });
const g = globalThis as unknown as Record<string, unknown>;
for (const key of ["window", "document", "HTMLElement", "Node"]) g[key] = (dom.window as unknown as Record<string, unknown>)[key];
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
g.IS_REACT_ACT_ENVIRONMENT = true;

const tx = `0x${"ab".repeat(32)}`;
const pool = "0x4dcc8e981e608510d576744f137b93b65affe7dd";

function report(overrides: Partial<IntelligenceReport> = {}): IntelligenceReport {
  const base: IntelligenceReport = {
    schemaVersion: "pairfi.intelligence.v1",
    id: "inv-1",
    ownerId: "owner",
    market: { chainId: 4663, venueId: "uniswap-v2", poolId: pool },
    generatedAtMs: Date.parse("2026-11-24T06:00:00.000Z"),
    status: "BLOCKED",
    executionAllowed: false,
    researchOnly: true,
    window: {
      current: { startMs: Date.parse("2026-11-24T05:55:00.000Z"), endMs: Date.parse("2026-11-24T06:00:00.000Z"), coverage: "unknown" },
      previous: { startMs: Date.parse("2026-11-24T05:50:00.000Z"), endMs: Date.parse("2026-11-24T05:55:00.000Z"), coverage: "unknown" },
    },
    stages: [{ name: "freshness", status: "blocked", detail: "Indexer checkpoint is behind the safe head." }],
    health: { status: "STALE", evaluatedAtMs: Date.parse("2026-11-24T06:00:00.000Z"), lagBlocks: 40, checkpointAgeMs: 180_000, reasons: ["checkpoint age"] },
    summary: "The indexer cannot prove this window.",
    sections: { priceAndVolume: [], liquidity: [], wallets: [], tokenRisk: [] },
    positiveObservations: [],
    negativeObservations: [],
    contradictions: [{ description: "Candle volume disagrees with raw swaps.", evidenceIds: ["e1"] }],
    evidence: [{
      id: "e1",
      category: "onchain-swap",
      market: { chainId: 4663, venueId: "uniswap-v2", poolId: pool },
      observedAtMs: Date.parse("2026-11-24T06:00:00.000Z"),
      source: { chainId: 4663, txHash: tx, blockNumber: 10 },
      description: "Swap log",
      data: {},
    }],
    dataQuality: { indexerStatus: "STALE", checkpointAgeMs: 180_000, lagBlocks: 40, swapCoverage: "unknown", historyGap: false, notes: [] },
    confidence: "none",
    limitations: ["History in this window cannot be proven."],
    monitoringSuggestions: [],
    persistence: "sql",
    activity: {
      schemaVersion: "pairfi.evidence.v0.1",
      market: { chainId: 4663, venueId: "uniswap-v2", poolId: pool },
      generatedAtMs: Date.parse("2026-11-24T06:00:00.000Z"),
      status: "BLOCKED",
      health: { status: "STALE", evaluatedAtMs: Date.parse("2026-11-24T06:00:00.000Z"), lagBlocks: 40, checkpointAgeMs: 180_000, reasons: [] },
      evidence: [],
      findings: [],
      warnings: [],
      executionAllowed: false,
    },
    proofProgress: null,
  };
  return { ...base, ...overrides };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function main() {
  const { render, screen, fireEvent, cleanup, act } = await import("@testing-library/react");
  const { AiInvestigationPanel } = await import("../components/terminal/ai-investigation-panel");
  const windowChoice = { windowMs: 5 * 60_000, label: "5m" } as const;
  const props = { chainId: 4663, venueId: "uniswap-v2", poolId: pool, pairLabel: "RUMOR/WETH", windowChoice };

  {
    const calls: string[] = [];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.startsWith("/api/intelligence/investigations?")) return json({ investigations: [] }, 401);
      throw new Error(`unexpected ${url}`);
    };
    await act(async () => {
      render(<AiInvestigationPanel {...props} fetchImpl={fetchImpl} />);
    });
    assert.match(screen.getByRole("region", { name: "PairFi AI investigation" }).textContent ?? "", /Sign in required/);
    cleanup();
    assert.deepEqual(calls, ["GET /api/intelligence/investigations?limit=20"]);
  }

  {
    const calls: Array<{ url: string; method: string; body: string | null; key: string | null }> = [];
    const blocked = report();
    assert.equal(needsProofResume(blocked), false);
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: typeof init?.body === "string" ? init.body : null, key: new Headers(init?.headers).get("idempotency-key") });
      if (method === "GET" && url.startsWith("/api/intelligence/investigations?")) return json({ investigations: [] });
      if (method === "POST") return json(blocked);
      if (url.endsWith("/evidence")) return json({ investigationId: blocked.id, evidence: blocked.evidence });
      throw new Error(`unexpected ${method} ${url}`);
    };
    await act(async () => {
      render(<AiInvestigationPanel {...props} fetchImpl={fetchImpl} />);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Analyze with PairFi AI" }));
    });
    const text = screen.getByRole("region", { name: "PairFi AI investigation" }).textContent ?? "";
    assert.match(text, /BLOCKED/);
    assert.match(text, /incomplete evidence coverage, not a confirmed token-risk finding/);
    assert.match(text, /No confirmed token-risk finding/);
    assert.match(text, /checkpoint age/);
    assert.match(text, /The indexer cannot prove this window/);
    assert.match(text, /History in this window cannot be proven/);
    assert.match(text, /Candle volume disagrees with raw swaps/);
    assert.match(text, /Confidence none/);
    assert.match(text, /saved in the evidence database/);
    assert.match(text, /Stages/);
    assert.match(text, /freshness · blocked/);
    assert.match(text, /onchain-swap/);
    assert.doesNotMatch(text, /Buy|Sell|forecast/i);
    const post = calls.find((call) => call.method === "POST");
    assert.ok(post);
    assert.equal(JSON.parse(post.body ?? "{}").windowMs, 5 * 60_000);
    assert.ok(post.key && post.key.length <= 80);
    assert.equal(post.key.includes(pool), false);
    cleanup();
  }

  {
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if ((init?.method ?? "GET") === "GET") return json({ investigations: [] });
      if (url === "/api/intelligence/investigations") return json({ error: "Unsupported market" }, 400);
      throw new Error(url);
    };
    await act(async () => {
      render(<AiInvestigationPanel {...props} venueId="uniswap-v3" fetchImpl={fetchImpl} />);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Analyze with PairFi AI" }));
    });
    assert.match(screen.getByRole("region", { name: "PairFi AI investigation" }).textContent ?? "", /Unsupported market/);
    cleanup();
  }

  {
    const fetchImpl = async (_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "GET") return json({ investigations: [] });
      throw new Error("socket hang up");
    };
    await act(async () => {
      render(<AiInvestigationPanel {...props} fetchImpl={fetchImpl} />);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Analyze with PairFi AI" }));
    });
    assert.match(screen.getByRole("region", { name: "PairFi AI investigation" }).textContent ?? "", /socket hang up/);
    cleanup();
  }

  {
    const saved = report({ id: "saved-1", summary: "Saved blocker." });
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "GET" && url.includes("limit=20")) return json({ investigations: [saved] });
      if (method === "GET" && url.endsWith("/evidence")) return json({ evidence: saved.evidence });
      if (method === "GET") return json(saved);
      throw new Error(method + url);
    };
    await act(async () => {
      render(<AiInvestigationPanel {...props} fetchImpl={fetchImpl} />);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Reopen saved BLOCKED/ }));
    });
    assert.match(screen.getByRole("region", { name: "PairFi AI investigation" }).textContent ?? "", /Saved blocker/);
    assert.match(screen.getByRole("region", { name: "PairFi AI investigation" }).textContent ?? "", /saved report/);
    cleanup();
  }

  {
    const stored = report({
      id: "saved-no-tx",
      summary: "Checkpoint evidence has no swap transaction.",
      stages: [],
      evidence: [{
        id: "checkpoint:4663",
        category: "indexer-checkpoint",
        market: { chainId: 4663, venueId: "uniswap-v2", poolId: pool },
        observedAtMs: Date.parse("2026-11-24T06:00:00.000Z"),
        source: { chainId: 4663, blockNumber: 10, name: "DiscoveryIndexerState.lastBlock" },
        description: "Indexer checkpoint used for freshness.",
        data: {},
      }],
    });
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "GET" && url.includes("limit=20")) return json({ investigations: [stored] });
      if (method === "GET" && url.endsWith("/evidence")) return json({ evidence: stored.evidence });
      if (method === "GET") return json(stored);
      throw new Error(method + url);
    };
    await act(async () => {
      render(<AiInvestigationPanel {...props} fetchImpl={fetchImpl} />);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Reopen saved BLOCKED/ }));
    });
    const region = screen.getByRole("region", { name: "PairFi AI investigation" });
    const text = region.textContent ?? "";
    assert.match(text, /Indexer checkpoint used for freshness/);
    assert.match(text, /DiscoveryIndexerState\.lastBlock/);
    assert.match(text, /block 10/);
    assert.match(text, /No transaction reference in the stored evidence/);
    assert.equal(region.querySelector('a[href*="/tx/"]'), null);
    assert.doesNotMatch(text, /Stages/);
    assert.doesNotMatch(text, /validate-market/);
    cleanup();
  }

  {
    const healthyBlocked = report({
      id: "blocked-complete",
      summary: "No finding remained verified.",
      health: { status: "HEALTHY", evaluatedAtMs: Date.parse("2026-11-24T06:00:00.000Z"), lagBlocks: 0, checkpointAgeMs: 1_000, reasons: [] },
      dataQuality: { indexerStatus: "HEALTHY", checkpointAgeMs: 1_000, lagBlocks: 0, swapCoverage: "complete", historyGap: false, notes: [] },
      window: {
        current: { startMs: Date.parse("2026-11-24T05:55:00.000Z"), endMs: Date.parse("2026-11-24T06:00:00.000Z"), coverage: "complete" },
        previous: { startMs: Date.parse("2026-11-24T05:50:00.000Z"), endMs: Date.parse("2026-11-24T05:55:00.000Z"), coverage: "complete" },
      },
      evidence: [],
    });
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "GET") return json({ investigations: [] });
      return json(healthyBlocked);
    };
    await act(async () => {
      render(<AiInvestigationPanel {...props} fetchImpl={fetchImpl} />);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Analyze with PairFi AI" }));
    });
    const text = screen.getByRole("region", { name: "PairFi AI investigation" }).textContent ?? "";
    assert.match(text, /BLOCKED/);
    assert.match(text, /No confirmed token-risk finding/);
    assert.match(text, /Freshness HEALTHY/);
    assert.doesNotMatch(text, /incomplete evidence coverage/);
    cleanup();
  }

  {
    const failed = report({
      id: "failed-provider",
      status: "FAILED",
      summary: "Evidence provider failed: timeout.",
      stages: [{ name: "collect-observations", status: "failed", detail: "timeout" }],
    });
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "GET") return json({ investigations: [] });
      if (String(input).endsWith("/evidence")) return json({ evidence: failed.evidence });
      return json(failed);
    };
    await act(async () => {
      render(<AiInvestigationPanel {...props} fetchImpl={fetchImpl} />);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Analyze with PairFi AI" }));
    });
    const text = screen.getByRole("region", { name: "PairFi AI investigation" }).textContent ?? "";
    assert.match(text, /FAILED/);
    assert.match(text, /evidence-provider failure, not a confirmed token-risk finding/);
    assert.match(text, /collect-observations · failed · timeout/);
    assert.doesNotMatch(text, /incomplete evidence coverage/);
    cleanup();
  }

  {
    const confirmed = report({
      id: "confirmed-risk",
      status: "COMPLETED",
      summary: "One verified token finding.",
      confidence: "high",
      health: { status: "HEALTHY", evaluatedAtMs: Date.parse("2026-11-24T06:00:00.000Z"), lagBlocks: 0, checkpointAgeMs: 1_000, reasons: [] },
      dataQuality: { indexerStatus: "HEALTHY", checkpointAgeMs: 1_000, lagBlocks: 0, swapCoverage: "complete", historyGap: false, notes: [] },
      window: {
        current: { startMs: Date.parse("2026-11-24T05:55:00.000Z"), endMs: Date.parse("2026-11-24T06:00:00.000Z"), coverage: "complete" },
        previous: { startMs: Date.parse("2026-11-24T05:50:00.000Z"), endMs: Date.parse("2026-11-24T05:55:00.000Z"), coverage: "complete" },
      },
      sections: {
        priceAndVolume: [],
        liquidity: [],
        wallets: [],
        tokenRisk: [{
          id: "tr1",
          status: "VERIFIED",
          classification: "onchain-fact",
          kind: "token-privilege",
          statement: "Owner can change the fee.",
          evidenceIds: ["e1"],
          calculations: {},
          limitations: [],
        }],
      },
    });
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "GET" && String(input).endsWith("/evidence")) return json({ evidence: confirmed.evidence });
      if (method === "GET") return json({ investigations: [] });
      return json(confirmed);
    };
    await act(async () => {
      render(<AiInvestigationPanel {...props} fetchImpl={fetchImpl} />);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Analyze with PairFi AI" }));
    });
    const text = screen.getByRole("region", { name: "PairFi AI investigation" }).textContent ?? "";
    assert.match(text, /COMPLETED/);
    assert.match(text, /Owner can change the fee/);
    assert.doesNotMatch(text, /No confirmed token-risk finding/);
    assert.doesNotMatch(text, /incomplete evidence coverage/);
    cleanup();
  }

  {
    const badTx = report({
      id: "bad-tx",
      summary: "Evidence names a value that is not a transaction hash.",
      evidence: [{
        id: "e-bad",
        category: "onchain-swap",
        market: { chainId: 4663, venueId: "uniswap-v2", poolId: pool },
        observedAtMs: Date.parse("2026-11-24T06:00:00.000Z"),
        source: { chainId: 4663, txHash: "not-a-hash", blockNumber: 11 },
        description: "Unlinked swap reference",
        data: {},
      }],
    });
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "GET" && url.includes("limit=20")) return json({ investigations: [badTx] });
      if (method === "GET" && url.endsWith("/evidence")) return json({ evidence: badTx.evidence });
      if (method === "GET") return json(badTx);
      throw new Error(method + url);
    };
    await act(async () => {
      render(<AiInvestigationPanel {...props} fetchImpl={fetchImpl} />);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Reopen saved BLOCKED/ }));
    });
    const region = screen.getByRole("region", { name: "PairFi AI investigation" });
    const text = region.textContent ?? "";
    assert.match(text, /not-a-hash/);
    assert.match(text, /block 11/);
    assert.equal(region.querySelector('a[href*="/tx/"]'), null);
    cleanup();
  }

  {
    let posts = 0;
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "GET") return json({ investigations: [] });
      posts += 1;
      if (posts === 1) throw new Error("socket hang up");
      return json(report({ id: "retried", summary: "Recovered after retry." }));
    };
    await act(async () => {
      render(<AiInvestigationPanel {...props} fetchImpl={fetchImpl} />);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Analyze with PairFi AI" }));
    });
    assert.match(screen.getByRole("region", { name: "PairFi AI investigation" }).textContent ?? "", /socket hang up/);
    assert.match(screen.getByRole("region", { name: "PairFi AI investigation" }).textContent ?? "", /Analyze with PairFi AI again to retry/);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Analyze with PairFi AI" }));
    });
    assert.match(screen.getByRole("region", { name: "PairFi AI investigation" }).textContent ?? "", /Recovered after retry/);
    assert.equal(posts, 2);
    cleanup();
  }

  console.log("validate:ai-investigation-ui passed");
}

void main();
