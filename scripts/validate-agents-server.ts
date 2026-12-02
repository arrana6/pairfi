import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { agentsDatabaseUrl, setAgentsDatabaseForTests, type AgentsDatabase } from "../lib/agents/db";
import { createMemoryAgentDefinitionStore, setAgentDefinitionStoreForTests } from "../lib/agents/definitions/store";
import { getTemplate } from "../lib/agents/definitions/templates";
import { proxyAgentsApi } from "../lib/agents/live/api-proxy";
import {
  createRemoteAgent,
  loadAgentRun,
  loadAgentRuns,
  loadMyAgentCards,
  loadMyAgentDetail,
  pauseRemoteAgent,
  resumeRemoteAgent,
  runRemoteAgent,
} from "../lib/agents/live/application-proxy";
import { setNativeCatalogForTests, type NativeCatalog, type NativeMarketFact } from "../lib/agents/live/native-catalog";
import { getPairBuilder, getSuggestion, listSuggestions, setAgentsChainReaderForTests, startPairBuilder } from "../lib/agents/live/service";
import type { ChainRead } from "../lib/agents/live/builder/chain-reader";
import type { ChainSnapshot } from "../lib/agents/live/builder/preflight";
import type { QuoteCandidate } from "../lib/agents/live/scout/signals";
import { agentsHealthBody, handleAgentsRequest } from "./agents/server";
import { reviewerFromAdmin, signReviewerContext } from "../lib/agents/live/review/authority";
import { setReviewDepsForTests } from "../lib/agents/live/review/service";
import { createMemoryReviewStore } from "../lib/agents/live/review/store";
import { action as reviewAction, BASE_2 as REVIEW_BASE_2, createHarness as createReviewHarness, manualInput as reviewManualInput } from "./agents-human-review/fixtures";

/**
 * Exact Prisma delegate names. A trailing word boundary keeps `asset` from
 * matching `assetObservation`, and `holder` from matching `holderSnapshot`.
 * Agents-owned models stay off this list.
 */
const FORBIDDEN_PRISMA_DELEGATES = [
  "adminAction",
  "adminNonce",
  "adminSession",
  "adminUser",
  "asset",
  "discoveredAsset",
  "discoveredCandle",
  "discoveredMarket",
  "discoveredSwap",
  "discoveryIndexerState",
  "discoveryMetricBucket",
  "discoveryMetricCursor",
  "feeChange",
  "holder",
  "indexerState",
  "liquiditySnapshot",
  "marketVenue",
  "multisigProposal",
  "narrative",
  "oracleSnapshot",
  "pair",
  "pairNarrative",
  "pairV4Graduation",
  "position",
  "priceSnapshot",
  "protocolFeeEvent",
  "protocolState",
  "riskAlert",
  "token",
  "tokenMetadata",
  "tokenTransfer",
  "tokenTransferCursor",
  "trade",
  "treasuryTransaction",
  "walletTokenBalance",
].join("|");

const forbiddenAgentsClientAccess = new RegExp(`client\\.(?:${FORBIDDEN_PRISMA_DELEGATES})\\b`);
const forbiddenAgentsPrismaAccess = new RegExp(
  `from "@/lib/db"|prisma\\.(?:${FORBIDDEN_PRISMA_DELEGATES})\\b|discovered(?:Market|Asset|Swap)\\b`,
);

const now = new Date("2026-09-29T12:00:00.000Z");
const base = "0x1111111111111111111111111111111111111111";
const weth = "0x2222222222222222222222222222222222222222";
const usdg = "0x3333333333333333333333333333333333333333";
const creator = "0x4444444444444444444444444444444444444444";
const admin = "0x5555555555555555555555555555555555555555";
const token = "a".repeat(64);
const password = "agents-db-password";

function pair(overrides: Partial<NativeMarketFact> = {}): NativeMarketFact {
  return {
    pairId: "pair-1",
    baseToken: base,
    baseSymbol: "PAIR",
    quoteAsset: weth,
    quoteSymbol: "WETH",
    status: "GRADUATED",
    isPrimary: true,
    volume24hUsd: "1200",
    tradeCount: 12,
    buyCount: 8,
    sellCount: 4,
    priceUsd: "0.2",
    launchPriceUsd: "0.1",
    lastTradeAt: "2026-09-29T11:00:00.000Z",
    creator,
    createdAt: "2020-01-01T00:00:00.000Z",
    txHash: null,
    liquidityUsd: "80000",
    ...overrides,
  };
}

function quote(overrides: Partial<QuoteCandidate> = {}): QuoteCandidate {
  return { address: usdg, symbol: "USDG", status: "ACTIVE", oracleStatus: "HEALTHY", type: "STABLECOIN", ...overrides };
}

function snapshot(overrides: Partial<ChainSnapshot> = {}): ChainSnapshot {
  return {
    chainId: 46630,
    expectedChainId: 46630,
    baseToken: base,
    quoteAsset: usdg,
    caller: creator,
    pairFiNative: true,
    indexedToken: true,
    creator,
    primaryRead: "ok",
    primaryPairId: "0xabc",
    primaryStatus: "GRADUATED",
    primaryGraduationRequired: true,
    quoteStatus: "ACTIVE",
    quoteOracleHealthy: true,
    duplicatePair: false,
    callerIsCreator: true,
    callerIsAssetManager: false,
    callerIsSuperAdmin: false,
    totalSupply: "1000000000000000000000000000",
    minSeed: "50000000000000000000000000",
    seedBps: 500,
    tokenBalance: "60000000000000000000000000",
    activationFee: "1000000",
    feeBalance: "2000000",
    secondaryGraduationTarget: "424242",
    simulationPrepared: true,
    simulationError: null,
    agentSignerRequested: false,
    ...overrides,
  };
}

function chain(overrides: Partial<ChainSnapshot> = {}): ChainRead {
  return { snapshot: snapshot(overrides), baseSymbol: "PAIR", quoteSymbol: "USDG", assetType: "STABLECOIN", creator };
}

function catalog(overrides: Partial<NativeCatalog> = {}): NativeCatalog {
  return { available: true, reason: null, pairs: [pair()], quotes: [quote()], ...overrides };
}

type SuggestionRow = {
  id: string;
  agentType: string;
  baseToken: string;
  baseSymbol: string;
  quoteAsset: string;
  quoteSymbol: string;
  category: string;
  score: number;
  confidence: number;
  confidenceLabel: string;
  rationale: unknown;
  signalData: unknown;
  status: string;
  eligibility: string;
  eligibilityReason: string | null;
  creator: string;
  pairId: string | null;
  createdAt: Date;
  expiresAt: Date;
  updatedAt: Date;
};

type ProposalRow = {
  id: string;
  suggestionId: string | null;
  sourceAgent: string;
  sourceSignals: unknown;
  baseToken: string;
  baseSymbol: string;
  quoteAsset: string;
  quoteSymbol: string;
  category: string;
  status: string;
  approvalPolicy: string;
  approvedBy: string | null;
  rejectedBy: string | null;
  rejectionReason: string | null;
  eligibility: unknown;
  createdAt: Date;
  expiresAt: Date;
  executedTxHash: string | null;
  executedPairId: string | null;
  updatedAt: Date;
  suggestion?: { creator: string } | null;
};

function memoryDatabase() {
  const suggestions: SuggestionRow[] = [];
  const proposals: ProposalRow[] = [];
  const database = {
    agentSuggestion: {
      async findMany(args: { where?: { creator?: string; status?: { in: string[] } }; orderBy?: { score: "desc" }; take?: number }) {
        let rows = suggestions.slice();
        if (args.where?.creator) rows = rows.filter((row) => row.creator === args.where?.creator);
        if (args.where?.status?.in) rows = rows.filter((row) => args.where?.status?.in.includes(row.status));
        if (args.orderBy?.score === "desc") rows.sort((a, b) => b.score - a.score);
        return rows.slice(0, args.take ?? rows.length);
      },
      async findUnique(args: { where: { id: string } }) {
        return suggestions.find((row) => row.id === args.where.id) ?? null;
      },
      async create(args: { data: SuggestionRow }) {
        const row = { ...args.data, updatedAt: args.data.updatedAt ?? now };
        suggestions.push(row);
        return row;
      },
      async update(args: { where: { id: string }; data: Partial<SuggestionRow> }) {
        const row = suggestions.find((item) => item.id === args.where.id);
        if (!row) throw new Error("missing suggestion");
        Object.assign(row, args.data, { updatedAt: now });
        return row;
      },
      async updateMany(args: { where: { id: { in: string[] } }; data: Partial<SuggestionRow> }) {
        let count = 0;
        for (const row of suggestions) {
          if (!args.where.id.in.includes(row.id)) continue;
          Object.assign(row, args.data);
          count += 1;
        }
        return { count };
      },
    },
    agentPairProposal: {
      async findUnique(args: { where: { id: string } }) {
        const row = proposals.find((item) => item.id === args.where.id);
        return row ? { ...row, suggestion: suggestions.find((item) => item.id === row.suggestionId) ?? null } : null;
      },
      async findUniqueOrThrow(args: { where: { id: string } }) { const row = proposals.find((item) => item.id === args.where.id)!; return { ...row, suggestion: suggestions.find((item) => item.id === row.suggestionId) ?? null }; },
      async createMany(args: { data: ProposalRow }) {
        const row = {
          ...args.data,
          createdAt: args.data.createdAt ?? now,
          updatedAt: now,
          suggestion: suggestions.find((item) => item.id === args.data.suggestionId) ?? null,
        };
        proposals.push(row);
        return { count: 1 };
      },
      async update(args: { where: { id: string }; data: Partial<ProposalRow> }) {
        const row = proposals.find((item) => item.id === args.where.id);
        if (!row) throw new Error("missing proposal");
        Object.assign(row, args.data, { updatedAt: now });
        return { ...row, suggestion: suggestions.find((item) => item.id === row.suggestionId) ?? null };
      },
    },
  };
  return { database: database as unknown as AgentsDatabase, suggestions, proposals };
}

function request(method: string, path: string, headers: Record<string, string> = {}): IncomingMessage {
  return { method, url: path, headers } as IncomingMessage;
}

async function main() {
const previousUrl = process.env.AGENTS_DATABASE_URL;
const previousDatabaseUrl = process.env.DATABASE_URL;
const previousNative = process.env.PAIRFI_NATIVE_DATABASE_URL;
const previousDiscovery = process.env.DISCOVERY_DATABASE_URL;
const previousAgentsUrl = process.env.PAIRFI_AGENTS_API_URL;
const previousAgentsToken = process.env.PAIRFI_AGENTS_API_TOKEN;
const previousFetch = globalThis.fetch;

try {
  delete process.env.AGENTS_DATABASE_URL;
  process.env.DATABASE_URL = "postgresql://pairfi:secret@127.0.0.1:5432/pairfi_native_46630";
  process.env.PAIRFI_NATIVE_DATABASE_URL = process.env.DATABASE_URL;
  process.env.DISCOVERY_DATABASE_URL = "postgresql://pairfi:secret@127.0.0.1:5432/pairfi_discovery";
  assert.throws(() => agentsDatabaseUrl(), /AGENTS_DATABASE_URL is not configured/);
  assert.throws(() => agentsDatabaseUrl({ AGENTS_DATABASE_URL: process.env.DATABASE_URL, DATABASE_URL: process.env.DATABASE_URL }), /separate from native/);
  assert.throws(() => agentsDatabaseUrl({ AGENTS_DATABASE_URL: process.env.DISCOVERY_DATABASE_URL }), /separate from native/);
  assert.throws(() => agentsDatabaseUrl({ AGENTS_DATABASE_URL: `postgresql://pairfi_agents:${password}@db.example:5432/pairfi_agents_preview` }), /localhost/);
  const agentsUrl = `postgresql://pairfi_agents:${password}@127.0.0.1:5432/pairfi_agents_preview`;
  assert.equal(agentsDatabaseUrl({ AGENTS_DATABASE_URL: agentsUrl, DATABASE_URL: process.env.DATABASE_URL }), agentsUrl);
  process.env.AGENTS_DATABASE_URL = agentsUrl;
  const health = agentsHealthBody();
  assert.deepEqual(health, { ok: true, service: "pairfi-agents", database: "pairfi_agents_preview" });
  assert.equal(JSON.stringify(health).includes(password), false);

  const unauthenticated = await handleAgentsRequest(request("GET", "/api/agents/suggestions"), undefined);
  assert.equal(unauthenticated.status, 401);
  const healthResponse = await handleAgentsRequest(request("GET", "/health"), undefined);
  assert.equal(healthResponse.status, 200);
  assert.equal(JSON.stringify(healthResponse.body).includes(password), false);

  const memory = memoryDatabase();
  setAgentsDatabaseForTests(memory.database);
  setNativeCatalogForTests(async () => catalog());
  setAgentsChainReaderForTests(async () => chain());

  const created = await listSuggestions({ now });
  assert.equal(created.available, true);
  assert.equal(created.suggestions.length, 1);
  assert.equal(memory.suggestions.length, 1);
  const suggestionId = created.suggestions[0].id;
  const read = await getSuggestion(suggestionId, now);
  assert.equal(read?.id, suggestionId);
  assert.equal(read?.baseSymbol, "PAIR");

  const authed = await handleAgentsRequest(request("GET", "/api/agents/suggestions", {
    authorization: `Bearer ${token}`,
    "x-pairfi-preview-host": "127.0.0.1:4192",
  }), undefined, { ...process.env, PAIRFI_AGENTS_API_TOKEN: token, PAIRFI_AGENTS_LOCAL_TEST: "1" });
  assert.equal(authed.status, 200);
  assert.equal((authed.body as { suggestions: unknown[] }).suggestions.length, 1);

  const proposal = await startPairBuilder({ baseToken: base, quoteAsset: usdg, caller: creator, suggestionId, now });
  assert.equal(proposal.storedStatus, "AWAITING_APPROVAL");
  assert.equal(proposal.secondaryPairHref, null);
  memory.proposals[0].eligibility = { eligible: true };
  setAgentsChainReaderForTests(async () => chain({ primaryStatus: "ACTIVE_CURVE" }));
  const blocked = await getPairBuilder(proposal.id, creator, now);
  assert.equal(blocked?.report.eligible, false);
  assert.equal(blocked?.secondaryPairHref, null);
  assert.notEqual((blocked?.report.checks.find((check) => check.id === "primary-graduated")?.state), "pass");

  setAgentsChainReaderForTests(async () => chain());
  // A30 (human review journey): legacy approve/reject routes share the authenticated, versioned review
  // service. A syntactically valid x-pairfi-admin-wallet header is no longer authority by itself.
  setReviewDepsForTests({ store: createMemoryReviewStore() });
  const serviceEnv = { ...process.env, PAIRFI_AGENTS_API_TOKEN: token, PAIRFI_AGENTS_LOCAL_TEST: "1" };
  const denied = await handleAgentsRequest(request("POST", `/api/agents/suggestions/${suggestionId}/approve`, {
    authorization: `Bearer ${token}`,
    "x-pairfi-preview-host": "127.0.0.1:4192",
  }), Buffer.from("{}"), serviceEnv);
  assert.equal(denied.status, 403);
  const walletOnly = await handleAgentsRequest(request("POST", `/api/agents/suggestions/${encodeURIComponent(proposal.id)}/approve`, {
    authorization: `Bearer ${token}`,
    "x-pairfi-preview-host": "127.0.0.1:4192",
    "x-pairfi-admin-wallet": admin,
  }), Buffer.from("{}"), serviceEnv);
  assert.equal(walletOnly.status, 403);
  assert.equal((walletOnly.body as { code: string }).code, "REVIEWER_CONTEXT_REQUIRED");
  const reviewerCtx = reviewerFromAdmin({ wallet: admin, sessionId: "validator-session", onChainRoles: { ASSET_MANAGER_ROLE: true } }, new Date());
  const signedFor = (proposalId: string, operation: string, requestId: string) => signReviewerContext(reviewerCtx, { proposalId, operation, requestId }, token, new Date());
  const missingPreconditions = await handleAgentsRequest(request("POST", `/api/agents/suggestions/${encodeURIComponent(proposal.id)}/approve`, {
    authorization: `Bearer ${token}`,
    "x-pairfi-preview-host": "127.0.0.1:4192",
    "x-pairfi-request-id": "req-legacy-approve",
    "x-pairfi-reviewer-context": signedFor(proposal.id, "legacy-approve", "req-legacy-approve"),
  }), Buffer.from("{}"), serviceEnv);
  assert.equal(missingPreconditions.status, 428);
  const wrongBinding = await handleAgentsRequest(request("POST", `/api/agents/suggestions/${encodeURIComponent(proposal.id)}/reject`, {
    authorization: `Bearer ${token}`,
    "x-pairfi-preview-host": "127.0.0.1:4192",
    "x-pairfi-request-id": "req-legacy-reject",
    "x-pairfi-reviewer-context": signedFor(proposal.id, "legacy-approve", "req-legacy-reject"),
  }), Buffer.from(JSON.stringify({ reason: "Not this quote." })), serviceEnv);
  assert.equal(wrongBinding.status, 403);
  // No legacy bypass: the stored Pair Builder row is unchanged by any of these calls.
  assert.equal(memory.proposals.find((row) => row.id === proposal.id)?.status, "AWAITING_APPROVAL");

  // Positive server boundary: a signed, request-bound reviewer context plus a valid versioned envelope decides a
  // proposal through handleAgentsRequest(). The store is seeded through the same boundary (owner submission and
  // reviewer revalidation). x-pairfi-admin-wallet is sent with a different wallet and must be ignored.
  {
    const harness = createReviewHarness();
    setReviewDepsForTests(harness.deps);
    const reviewOwner = `usr_${"b".repeat(64)}`;
    const decoyWallet = "0xdec0000000000000000000000000000000000001";
    let seq = 0;
    const call = async (method: string, path: string, operation: string | null, proposalId: string | null, payload?: unknown, extra: Record<string, string> = {}) => {
      const requestId = `req-boundary-${++seq}`;
      const headers: Record<string, string> = { authorization: `Bearer ${token}`, "x-pairfi-preview-host": "127.0.0.1:4192", "x-pairfi-request-id": requestId, ...extra };
      if (operation) headers["x-pairfi-reviewer-context"] = signedFor(proposalId as string, operation, requestId);
      return handleAgentsRequest(request(method, path, headers), payload === undefined ? undefined : Buffer.from(JSON.stringify(payload)), serviceEnv);
    };
    const signedProposalCall = (method: string, id: string, suffix: string, operation: string, payload?: unknown, extra?: Record<string, string>) =>
      call(method, `/api/agents/proposals/${encodeURIComponent(id)}${suffix}`, operation, id, payload, extra);
    const submit = async (overrides: Parameters<typeof reviewManualInput>[0]) => {
      const res = await call("POST", "/api/agents/proposals", null, null, reviewManualInput(overrides), { "x-pairfi-agent-owner": reviewOwner });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return (res.body as { proposalId: string }).proposalId;
    };
    type Detail = { decision: string; stateVersion: number; evidenceDigest: string; latestValidation: { id: string } | null };
    const detail = async (id: string) => {
      const res = await signedProposalCall("GET", id, "?revision=1", "detail");
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body as Detail;
    };

    // A) APPROVED
    const approveId = await submit({});
    const revalidated = await signedProposalCall("POST", approveId, "/revalidate", "revalidate", { revision: 1 });
    assert.equal(revalidated.status, 200, JSON.stringify(revalidated.body));
    const before = await detail(approveId);
    assert.equal(before.decision, "PENDING");
    assert.ok(before.latestValidation, "a passing validation of this revision exists");
    const envelope = { revision: 1, expectedVersion: before.stateVersion, evidenceDigest: before.evidenceDigest, validationId: before.latestValidation!.id, idempotencyKey: "boundary-approve-1" };
    const approved = await signedProposalCall("POST", approveId, "/approve", "approve", envelope, { "x-pairfi-admin-wallet": decoyWallet });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.equal((approved.body as { decision: string }).decision, "APPROVED");
    assert.equal((approved.body as { signing: unknown }).signing, null, "approval never returns signing authority");
    assert.equal((await detail(approveId)).decision, "APPROVED");
    const approvedEvents = Object.values(harness.store.snapshot().events).filter((e) => e.proposalId === approveId && e.action === "APPROVED");
    assert.equal(approvedEvents.length, 1, "exactly one APPROVED audit event");
    assert.equal(approvedEvents[0].actor, reviewerCtx.wallet, "decision attributed to the signed context, not x-pairfi-admin-wallet");
    // The envelope bound to approve cannot be replayed as a reject.
    const replay = await call("POST", `/api/agents/proposals/${encodeURIComponent(approveId)}/reject`, null, null, { revision: 1, expectedVersion: before.stateVersion, idempotencyKey: "x", reasonCode: "OTHER", reason: "no" }, { "x-pairfi-reviewer-context": signedFor(approveId, "approve", "req-replay"), "x-pairfi-request-id": "req-replay" });
    assert.equal(replay.status, 403);

    // B) REJECTED
    const rejectId = await submit({ action: reviewAction({ baseToken: REVIEW_BASE_2 }) });
    const pending = await detail(rejectId);
    assert.equal(pending.decision, "PENDING");
    const rejected = await signedProposalCall("POST", rejectId, "/reject", "reject", { revision: 1, expectedVersion: pending.stateVersion, idempotencyKey: "boundary-reject-1", reasonCode: "MARKET_NOT_SUITABLE", reason: "Quote liquidity is too thin." }, { "x-pairfi-admin-wallet": decoyWallet });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
    assert.equal((rejected.body as { decision: string }).decision, "REJECTED");
    assert.equal((await detail(rejectId)).decision, "REJECTED");
    const rejectedEvents = Object.values(harness.store.snapshot().events).filter((e) => e.proposalId === rejectId && e.action === "REJECTED");
    assert.equal(rejectedEvents.length, 1);
    assert.equal(rejectedEvents[0].actor, reviewerCtx.wallet);
  }
  setReviewDepsForTests(null);

  setNativeCatalogForTests(async () => ({ available: false, reason: "DEXOMO native API is unavailable.", pairs: [], quotes: [] }));
  const unavailable = await listSuggestions({ now });
  assert.equal(unavailable.available, false);
  assert.equal(unavailable.suggestions.length, 0);

  const dyor = await handleAgentsRequest(request("GET", `/api/intel/dyor/46630/${base}`, {
    authorization: `Bearer ${token}`,
    "x-pairfi-preview-host": "127.0.0.1:4192",
  }), undefined, { ...process.env, PAIRFI_AGENTS_API_TOKEN: token, PAIRFI_AGENTS_LOCAL_TEST: "1" });
  assert.equal(dyor.status, 200);
  assert.equal((dyor.body as { source: string }).source, "unavailable");
  assert.equal(JSON.stringify(dyor.body).includes("0.2"), false);

  const template = getTemplate("rwa-scout");
  const owner = "usr_" + "1".repeat(64);
  const draft = {
    templateId: template.id,
    name: "Early RWA Hunter",
    instructions: template.instructions,
    strategyConfig: template.strategyConfig,
    schedulePreset: "every-15-minutes",
    enabled: true,
  };
  const savedAgentsUrl = process.env.AGENTS_DATABASE_URL;
  const savedDiscoveryUrl = process.env.DISCOVERY_DATABASE_URL;
  delete process.env.AGENTS_DATABASE_URL;
  delete process.env.DISCOVERY_DATABASE_URL;
  setAgentDefinitionStoreForTests(createMemoryAgentDefinitionStore());
  const localEnv = { ...process.env, PAIRFI_AGENTS_API_TOKEN: token, PAIRFI_AGENTS_LOCAL_TEST: "1" };
  const createdAgent = await handleAgentsRequest(request("POST", "/api/agents/definitions", {
    authorization: `Bearer ${token}`,
    "x-pairfi-preview-host": "127.0.0.1:4192",
    "x-pairfi-agent-owner": owner,
  }), Buffer.from(JSON.stringify(draft)), localEnv);
  assert.equal(createdAgent.status, 200);
  const createdId = (createdAgent.body as { agent: { id: string; enabled: boolean; schedulePreset: string } }).agent.id;
  const listed = await handleAgentsRequest(request("GET", "/api/agents/my", {
    authorization: `Bearer ${token}`,
    "x-pairfi-preview-host": "127.0.0.1:4192",
    "x-pairfi-agent-owner": owner,
  }), undefined, localEnv);
  assert.equal(listed.status, 200);
  assert.equal((listed.body as { agents: { id: string }[] }).agents.some((agent) => agent.id === createdId), true);
  const paused = await handleAgentsRequest(request("POST", `/api/agents/definitions/${createdId}/pause`, {
    authorization: `Bearer ${token}`,
    "x-pairfi-preview-host": "127.0.0.1:4192",
    "x-pairfi-agent-owner": owner,
  }), Buffer.from("{}"), localEnv);
  assert.equal(paused.status, 200);
  assert.equal((paused.body as { agent: { enabled: boolean } }).agent.enabled, false);
  const resumed = await handleAgentsRequest(request("POST", `/api/agents/definitions/${createdId}/resume`, {
    authorization: `Bearer ${token}`,
    "x-pairfi-preview-host": "127.0.0.1:4192",
    "x-pairfi-agent-owner": owner,
  }), Buffer.from("{}"), localEnv);
  assert.equal(resumed.status, 200);
  assert.equal((resumed.body as { agent: { enabled: boolean; nextRunAt: string | null } }).agent.enabled, true);
  assert.equal(Boolean((resumed.body as { agent: { nextRunAt: string | null } }).agent.nextRunAt), true);
  const ran = await handleAgentsRequest(request("POST", `/api/agents/definitions/${createdId}/run`, {
    authorization: `Bearer ${token}`,
    "x-pairfi-preview-host": "127.0.0.1:4192",
    "x-pairfi-agent-owner": owner,
  }), Buffer.from("{}"), localEnv);
  assert.equal(ran.status, 200);
  assert.equal((ran.body as { chainWrite: boolean }).chainWrite, false);
  assert.equal(typeof (ran.body as { run: { id: string } }).run.id, "string");
  setAgentDefinitionStoreForTests(null);
  if (savedAgentsUrl == null) delete process.env.AGENTS_DATABASE_URL;
  else process.env.AGENTS_DATABASE_URL = savedAgentsUrl;
  if (savedDiscoveryUrl == null) delete process.env.DISCOVERY_DATABASE_URL;
  else process.env.DISCOVERY_DATABASE_URL = savedDiscoveryUrl;

  process.env.PAIRFI_AGENTS_API_URL = "http://127.0.0.1:4192";
  process.env.PAIRFI_AGENTS_API_TOKEN = token;
  let forwarded = "";
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    forwarded = String((init?.headers as Headers).get("authorization"));
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const proxied = await proxyAgentsApi(new Request("https://pairfi-git-integration-pairfi-v1-agents-me-deb8.vercel.app/api/agents/suggestions"));
  assert.equal(proxied.status, 200);
  assert.equal(forwarded, `Bearer ${token}`);
  assert.equal((await proxied.text()).includes(token), false);

  process.env.PAIRFI_AGENTS_API_URL = "https://aggregate-gourmet-mercy-including.trycloudflare.com";
  const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const previewHost = "pairfi-git-integration-pairfi-agents-chainwide-v1-me-deb8.vercel.app";
  const proxyOwner = "own_11111111-1111-4111-8111-111111111111";
  const calls: { url: string; method: string; owner: string; authorization: string; body: string }[] = [];
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const target = String(url);
    calls.push({
      url: target,
      method: init?.method ?? "GET",
      owner: headers.get("x-pairfi-agent-owner") ?? "",
      authorization: headers.get("authorization") ?? "",
      body: typeof init?.body === "string" ? init.body : "",
    });
    if (target.endsWith("/api/agents/my")) return jsonResponse({ ownerId: proxyOwner, agents: [{ id: "agent-1", name: "Early RWA Hunter", enabled: true }] });
    if (target.endsWith("/definitions/agent-1") && (init?.method ?? "GET") === "GET") {
      return jsonResponse({ ownerId: proxyOwner, agent: { id: "agent-1", templateId: "rwa-scout", name: "Early RWA Hunter", instructions: "Scan", scheduleLabel: "every 15 minutes", enabled: true } });
    }
    if (target.endsWith("/api/agents/definitions") && init?.method === "POST") return jsonResponse({ ownerId: proxyOwner, agent: { id: "agent-1" } });
    if (target.endsWith("/pause")) return jsonResponse({ ownerId: proxyOwner, agent: { id: "agent-1", enabled: false } });
    if (target.endsWith("/resume")) return jsonResponse({ ownerId: proxyOwner, agent: { id: "agent-1", enabled: true } });
    if (target.endsWith("/run")) return jsonResponse({ ownerId: proxyOwner, run: { id: "run-1", status: "COMPLETED", scannedCount: 0 }, chainWrite: false });
    if (target.includes("/api/agents/runs?")) return jsonResponse({ ownerId: proxyOwner, runs: [{ id: "run-1", status: "completed" }] });
    if (target.endsWith("/api/agents/runs/run-1")) return jsonResponse({ ownerId: proxyOwner, run: { id: "run-1" }, signals: [] });
    return jsonResponse({ error: "unexpected" }, 500);
  }) as typeof fetch;
  const cards = await loadMyAgentCards(proxyOwner, previewHost);
  const detail = await loadMyAgentDetail(proxyOwner, "agent-1", previewHost);
  const createdRemote = await createRemoteAgent(proxyOwner, { name: "Early RWA Hunter", ownerId: "drop-me" }, previewHost);
  const pausedRemote = await pauseRemoteAgent(proxyOwner, "agent-1", previewHost);
  const resumedRemote = await resumeRemoteAgent(proxyOwner, "agent-1", previewHost);
  const ranRemote = await runRemoteAgent(proxyOwner, "agent-1", previewHost);
  const history = await loadAgentRuns(proxyOwner, "agent-1", previewHost);
  const runDetail = await loadAgentRun(proxyOwner, "run-1", previewHost);
  assert.equal(cards[0]?.name, "Early RWA Hunter");
  assert.equal(detail?.templateId, "rwa-scout");
  assert.equal(createdRemote.id, "agent-1");
  assert.equal(calls[2]?.body.includes("drop-me"), false);
  assert.equal(pausedRemote.id, "agent-1");
  assert.equal(resumedRemote.id, "agent-1");
  assert.equal(ranRemote.chainWrite, false);
  assert.equal(ranRemote.run.id, "run-1");
  assert.equal(history.length, 1);
  assert.equal(runDetail?.run && typeof runDetail.run === "object", true);
  assert.equal(calls.every((call) => call.authorization === `Bearer ${token}` && call.owner === proxyOwner && call.url.startsWith("https://aggregate-gourmet-mercy-including.trycloudflare.com/")), true);
  assert.equal(JSON.stringify({ cards, detail, createdRemote, ranRemote, history, runDetail }).includes(token), false);

  const serverSource = readFileSync(new URL("./agents/server.ts", import.meta.url), "utf8");
  const serviceSource = readFileSync(new URL("../lib/agents/live/service.ts", import.meta.url), "utf8");
  const dbSource = readFileSync(new URL("../lib/agents/db.ts", import.meta.url), "utf8");
  const approveSource = readFileSync(new URL("../app/api/agents/suggestions/[id]/approve/route.ts", import.meta.url), "utf8");
  const rejectSource = readFileSync(new URL("../app/api/agents/suggestions/[id]/reject/route.ts", import.meta.url), "utf8");
  const nativeSource = readFileSync(new URL("../lib/agents/live/native-catalog.ts", import.meta.url), "utf8");
  assert.match(serviceSource, /readChainSnapshot/);
  assert.match(serviceSource, /loadNativeCatalog/);
  assert.match(nativeSource, /loopbackHttpGet/);
  assert.match(serverSource, /handleAgentApplication/);
  assert.match(serverSource, /buildAgentsDyorReport/);
  assert.doesNotMatch(serviceSource, forbiddenAgentsPrismaAccess);
  assert.doesNotMatch(dbSource, forbiddenAgentsClientAccess);
  assert.match("client.asset", forbiddenAgentsClientAccess);
  assert.match("client.pair", forbiddenAgentsClientAccess);
  assert.match("client.token", forbiddenAgentsClientAccess);
  assert.match("client.trade", forbiddenAgentsClientAccess);
  assert.match("client.holder", forbiddenAgentsClientAccess);
  assert.match("client.discoveredAsset", forbiddenAgentsClientAccess);
  assert.match("client.discoveredMarket", forbiddenAgentsClientAccess);
  assert.match("prisma.asset", forbiddenAgentsPrismaAccess);
  assert.doesNotMatch("client.assetObservation", forbiddenAgentsClientAccess);
  assert.doesNotMatch("client.poolObservation", forbiddenAgentsClientAccess);
  assert.doesNotMatch("client.walletObservation", forbiddenAgentsClientAccess);
  assert.doesNotMatch("client.holderSnapshot", forbiddenAgentsClientAccess);
  assert.doesNotMatch("client.agentDefinition", forbiddenAgentsClientAccess);
  assert.doesNotMatch("client.agentRun", forbiddenAgentsClientAccess);
  assert.doesNotMatch("client.agentSignal", forbiddenAgentsClientAccess);
  assert.doesNotMatch("client.agentActivity", forbiddenAgentsClientAccess);
  assert.doesNotMatch("client.agentSuggestion", forbiddenAgentsClientAccess);
  assert.doesNotMatch("client.agentPairProposal", forbiddenAgentsClientAccess);
  assert.doesNotMatch("prisma.assetObservation", forbiddenAgentsPrismaAccess);
  assert.doesNotMatch(serverSource + serviceSource, /sendTransaction|writeContract|privateKey/);
  assert.match(approveSource, /adminRoute\(\["SUPER_ADMIN", "ASSET_MANAGER"\]/);
  assert.match(rejectSource, /adminRoute\(\["SUPER_ADMIN", "ASSET_MANAGER"\]/);
  assert.match(approveSource + rejectSource, /proxyAgentsApi/);
  console.log("agents server validation passed");
} finally {
  setAgentsDatabaseForTests(null);
  setAgentDefinitionStoreForTests(null);
  setNativeCatalogForTests(null);
  setAgentsChainReaderForTests(null);
  if (previousUrl == null) delete process.env.AGENTS_DATABASE_URL;
  else process.env.AGENTS_DATABASE_URL = previousUrl;
  if (previousDatabaseUrl == null) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = previousDatabaseUrl;
  if (previousNative == null) delete process.env.PAIRFI_NATIVE_DATABASE_URL;
  else process.env.PAIRFI_NATIVE_DATABASE_URL = previousNative;
  if (previousDiscovery == null) delete process.env.DISCOVERY_DATABASE_URL;
  else process.env.DISCOVERY_DATABASE_URL = previousDiscovery;
  if (previousAgentsUrl == null) delete process.env.PAIRFI_AGENTS_API_URL;
  else process.env.PAIRFI_AGENTS_API_URL = previousAgentsUrl;
  if (previousAgentsToken == null) delete process.env.PAIRFI_AGENTS_API_TOKEN;
  else process.env.PAIRFI_AGENTS_API_TOKEN = previousAgentsToken;
  globalThis.fetch = previousFetch;
}
}

void main();
