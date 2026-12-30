/** Integration fixtures only: no database connection, migrations, chain writes or email delivery. */
import assert from "node:assert/strict";
import { createRobinhoodObservationProvider } from "../lib/agents/strategy/chain-provider";
import { blankObservationQuery } from "../lib/agents/strategy/observations";
import { loadObservationDetails } from "../lib/agents/observations/catalog";
import { emptyObservationCatalog } from "../lib/agents/observations/service";
import { setAgentsDatabaseForTests, type AgentsDatabase } from "../lib/agents/db";
import { authenticatedOwnerId } from "../lib/auth/privy-session";
import { persistSuggestionNotification, listNotifications, readNotification, deliverAgentEmails } from "../lib/agents/runtime/notifications";
import { readBackendNotifications } from "../lib/terminal/notifications";
import type { AgentSuggestion } from "../lib/agents/live/types";
import { PrismaStrategyStore } from "../lib/agents/strategy/prisma-store";
import type { AgentRun } from "../lib/agents/strategy/types";
import type { PrismaClient, AgentNotification, AgentEmailDelivery } from "../lib/generated/prisma/client";

const TOKEN = `0x${"11".repeat(20)}`, QUOTE = `0x${"22".repeat(20)}`, POOL = `0x${"33".repeat(20)}`;

async function providerIntegration() {
  const now = new Date();
  const env = { ...process.env }, fetch = globalThis.fetch;
  const globalDb = globalThis as unknown as { prisma?: PrismaClient };
  const previousDb = globalDb.prisma;
  let cursorReads = 0, marketReads = 0, historyReads = 0;
  let hasCursor = true;
  const fakeDb = {
    $transaction: async <T>(fn: (db: unknown) => Promise<T>) => fn(fakeDb),
    $queryRaw: async () => [],
    tokenTransferCursor: { findUnique: async () => {
      cursorReads++;
      return hasCursor ? { indexedBlockHash: "confirmed", completeness: "complete", historyComplete: true,
        coveredFrom: new Date(now.getTime() - 48 * 3600_000), coveredTo: now } : null;
    } },
    tokenTransfer: { count: async () => 0, findMany: async () => [] },
    walletTokenBalance: { findMany: async () => [] },
    walletObservation: { findFirst: async () => null },
    holderSnapshot: { findMany: async () => [] },
  };
  try {
    delete process.env.AGENTS_DATABASE_URL;
    delete process.env.PAIRFI_NATIVE_API_URL;
    delete process.env.TRANSFER_DATABASE_URL;
    globalDb.prisma = fakeDb as unknown as PrismaClient;
    process.env.PAIRFI_DISCOVERY_API_URL = "https://discovery.integration.invalid";
    process.env.PAIRFI_DISCOVERY_API_TOKEN = "fixture-only";
    globalThis.fetch = async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === "/markets") {
        marketReads++;
        return Response.json({ markets: [{ marketKey: `4663:uniswap-v2:${POOL}`, chainId: 4663, poolId: POOL, poolAddress: POOL, venueId: "uniswap-v2",
          base: { address: TOKEN, normalizedAddress: TOKEN, symbol: "BASE" }, quote: { address: QUOTE, normalizedAddress: QUOTE, symbol: "QUOTE" },
          priceUsd: "1", priceQuote: "2", liquidityUsd: "1000", metricsAsOf: now.toISOString(), buys24h: 7, sells24h: 2 }], nextCursor: null });
      }
      historyReads++;
      if (path.endsWith("/candles")) return Response.json({ candles: [], history: "partial-indexed" });
      if (path.endsWith("/swaps")) return Response.json({ swaps: [], nextCursor: null });
      throw new Error(`Unexpected fixture request: ${path}`);
    };
    const batch = await createRobinhoodObservationProvider().load(blankObservationQuery(now.toISOString()));
    assert.equal(batch.observations.length, 2);
    assert.equal(marketReads, 1, "Candidate catalog must be reused for token details");
    assert.equal(cursorReads, 2, "Each token's concurrent consumers share one detail read");
    assert.equal(historyReads, 3, "Base and quote share the two candles and one swaps request");
    assert.equal(batch.coverage?.transfers, 0);
    assert.equal(batch.coverage?.wallets, 0);
    assert.ok(batch.coverage?.sources.includes("transfers"));
    const base = batch.observations.find(row => row.subjectRef === TOKEN)!;
    assert.equal(base.whaleAccumulationWallets, 0);
    assert.equal(base.evidence.walletCoverage, "complete");
    assert.ok(base.evidence.intelligence);
    const quote = batch.observations.find(row => row.subjectRef === QUOTE)!;
    assert.equal(quote.buyCount, 2);
    assert.equal(quote.quoteAsset, TOKEN, "Quote-side observations must use the opposite asset");
    assert.equal(quote.quoteSymbol, "BASE");
    const catalog = emptyObservationCatalog(now, 4663, 46630);
    catalog.transferCoverage = { historyComplete: true, windowComplete: true, truncated: false, coveredFrom: null, coveredTo: null };
    hasCursor = false;
    const missing = await loadObservationDetails(catalog, 4663, TOKEN);
    assert.equal(missing.availability.transfers, "unavailable");
    assert.equal(missing.transferCoverage, undefined, "Unavailable token detail must clear inherited coverage");
    console.log("PASS combined default provider: detail/history caching, transfer coverage, quote direction, intelligence and unavailable isolation");
  } finally {
    globalDb.prisma = previousDb;
    globalThis.fetch = fetch;
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
  }
}

async function notificationIntegration() {
  const now = new Date("2026-10-10T12:00:00Z");
  const owner = authenticatedOwnerId("did:privy:integration"), other = authenticatedOwnerId("did:privy:other");
  const notifications = new Map<string, AgentNotification>();
  const deliveries = new Map<string, AgentEmailDelivery>();
  let suggestionWrites = 0;
  const activeRun = { status: "RUNNING", attempt: 1 };
  let enabled = true;
  const preference = () => ({ emailEnabled: enabled, verifiedEmail: "fixture@example.invalid" });
  const db = {
    agentDefinition: {
      findUnique: async () => ({ id: "agent", ownerId: owner, name: "Integration" }),
      update: async () => ({ id: "agent", ownerId: owner }),
    },
    agentActivity: { findUnique: async () => null },
    agentRun: { findUnique: async () => activeRun },
    agentSuggestion: { createMany: async () => { suggestionWrites++; return { count: 1 }; } },
    agentNotificationPreference: { findUnique: async () => preference() },
    agentNotification: {
      createMany: async ({ data }: { data: AgentNotification }) => { if (!notifications.has(data.id)) notifications.set(data.id, { ...data, readAt: null }); },
      findMany: async ({ where }: { where: { ownerId: string } }) => [...notifications.values()].filter(row => row.ownerId === where.ownerId),
      updateMany: async ({ where, data }: { where: { id: string; ownerId: string }; data: { readAt: Date | null } }) => {
        const row = notifications.get(where.id);
        if (!row || row.ownerId !== where.ownerId) return { count: 0 };
        Object.assign(row, data); return { count: 1 };
      },
    },
    agentEmailDelivery: {
      createMany: async ({ data }: { data: AgentEmailDelivery }) => {
        if (!deliveries.has(data.id)) deliveries.set(data.id, { ...data, status: "PENDING", attempts: 0, claimToken: null, leaseUntil: null, nextAttemptAt: now });
      },
      findMany: async () => [...deliveries.values()].filter(row => row.status === "PENDING" || row.status === "SENDING").map(row => ({ ...row })),
      updateMany: async ({ where, data }: { where: Partial<AgentEmailDelivery>; data: Omit<Partial<AgentEmailDelivery>, "attempts"> & { attempts?: { increment: number } } }) => {
        const row = deliveries.get(where.id!);
        if (!row || Object.entries(where).some(([key, value]) => row[key as keyof AgentEmailDelivery] !== value)) return { count: 0 };
        const { attempts, ...patch } = data;
        Object.assign(row, patch);
        if (attempts) row.attempts += attempts.increment;
        return { count: 1 };
      },
    },
  } as unknown as AgentsDatabase;
  const suggestion = { id: "suggestion", definitionId: "agent", status: "SUGGESTED", score: 85, confidence: 80, suggestedAction: "OPPORTUNITY",
    baseToken: TOKEN, baseSymbol: "BASE", quoteAsset: QUOTE, quoteSymbol: "QUOTE", rationale: ["Observed wallet convergence."], createdAt: now.toISOString() } as AgentSuggestion;
  setAgentsDatabaseForTests(db);
  try {
    await persistSuggestionNotification(db, { ...suggestion, score: 69 });
    assert.equal(notifications.size, 0);
    await Promise.all([persistSuggestionNotification(db, suggestion), persistSuggestionNotification(db, suggestion)]);
    assert.equal(notifications.size, 1);
    assert.equal(deliveries.size, 1);
    const id = `suggestion:${suggestion.id}`;
    assert.equal((await listNotifications(other)).length, 0);
    assert.equal(await readNotification(other, id, true), false);
    assert.equal(await readNotification(owner, id, true), true);
    assert.equal((await listNotifications(owner))[0].deepLink, "/agents/my/agent?suggestion=suggestion");
    const row = deliveries.get(id)!;
    assert.equal(await deliverAgentEmails(undefined, now), 0);
    assert.equal(row.attempts, 0);
    await deliverAgentEmails({ send: async () => { throw new Error("Fixture delivery failure"); } }, now);
    assert.equal(row.status, "PENDING");
    assert.equal(row.attempts, 1);
    assert.ok(row.nextAttemptAt > now);
    let sends = 0;
    const mailer = { send: async ({ idempotencyKey }: { idempotencyKey: string }) => { assert.equal(idempotencyKey, id); sends++; } };
    await Promise.all([deliverAgentEmails(mailer, row.nextAttemptAt), deliverAgentEmails(mailer, row.nextAttemptAt)]);
    assert.equal(sends, 1);
    assert.equal(row.status, "DELIVERED");
    // A lost acknowledgement retries with the same provider idempotency key.
    row.status = "SENDING"; row.leaseUntil = now;
    await deliverAgentEmails(mailer, now);
    assert.equal(sends, 2);
    row.status = "PENDING"; enabled = false;
    await deliverAgentEmails(mailer, now);
    assert.equal(row.status, "CANCELLED");
    assert.equal(sends, 2);
    row.status = "PENDING"; row.attempts = 5;
    await deliverAgentEmails(mailer, now);
    assert.equal(row.status, "FAILED");
    console.log("PASS notifications: qualification, retry deduplication, ownership, no-provider durability, competing claims, retry identity, preference revocation and attempt limit");
    const store = new PrismaStrategyStore();
    const attempt = { id: "run", agentId: "agent", attempt: 1 } as AgentRun;
    activeRun.status = "FAILED";
    await assert.rejects(() => store.saveSuggestion(suggestion, attempt), /lease lost/);
    activeRun.status = "RUNNING"; activeRun.attempt = 2;
    await assert.rejects(() => store.saveSuggestion(suggestion, attempt), /lease lost/);
    assert.equal(suggestionWrites, 0, "A terminated or superseded attempt must not persist results");
    await store.saveSuggestion(suggestion, { ...attempt, attempt: 2 });
    assert.equal(suggestionWrites, 1);
    assert.equal(notifications.size, 1);
    console.log("PASS durable strategy adapter: terminated/superseded run fencing and accepted current attempt");
  } finally { setAgentsDatabaseForTests(null); }
}

function notificationView() {
  const rows = readBackendNotifications([
    {
      id: "suggestion:1",
      agentId: "agent-1",
      market: "ABC/WETH",
      score: 80,
      summary: "Volume window differed.",
      deepLink: "/agents/my/agent-1?suggestion=1",
      readAt: null,
      createdAt: "2026-10-10T12:00:00.000Z",
    },
    { id: "suggestion:zero", agentId: "agent-1", market: "ABC/WETH", score: 0, summary: "Stored zero.", deepLink: "/agents/my/agent-1", readAt: null, createdAt: "2026-10-10T12:00:00.000Z" },
    { id: "", agentId: "dropped" },
  ], [{ id: "agent-1", name: "Volume watch", marketHref: "/pairs/0xabc" }]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]?.read, false);
  assert.equal(rows[0]?.agentName, "Volume watch");
  assert.equal(rows[0]?.scoreLabel, "80");
  assert.equal(rows[0]?.marketHref, "/pairs/0xabc");
  assert.equal(rows[0]?.deepLink, "/agents/my/agent-1?suggestion=1");
  assert.equal(rows[0]?.createdLabel.includes("2026"), true);
  assert.equal(rows[1]?.scoreLabel, "0");
  const missing = readBackendNotifications([{
    id: "n2",
    agentId: "missing",
    market: "",
    score: null,
    summary: "",
    deepLink: "https://evil.example",
    readAt: "2026-10-10T12:00:00.000Z",
    createdAt: "not-a-date",
  }]);
  assert.equal(missing[0]?.agentName, "Agent unavailable");
  assert.equal(missing[0]?.scoreLabel, "Score unavailable");
  assert.equal(missing[0]?.summary, "Why Now unavailable");
  assert.equal(missing[0]?.marketLabel, "Market unavailable");
  assert.equal(missing[0]?.createdLabel, "Time unavailable");
  assert.equal(missing[0]?.read, true);
  assert.equal(missing[0]?.deepLink, "/agents/my/missing");
  assert.equal(missing[0]?.marketHref, null);
  console.log("PASS notification view uses stored rows and does not invent missing facts");
}

async function main() {
  notificationView();
  await providerIntegration();
  await notificationIntegration();
}
main().catch(error => { console.error(error); process.exitCode = 1; });
