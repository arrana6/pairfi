/**
 * Agents human review: revision concurrency and readiness truthfulness.
 * Deterministic interleavings use explicit async barriers placed inside the fact readers (no sleeps, no timers):
 * an operation is paused after its async reads and before its committing transaction, a competing operation runs
 * to completion, then the paused operation resumes. Any network call fails the run.
 */
import assert from "node:assert/strict";
import type { ReviewPrincipal } from "../lib/agents/live/review/authority";
import type { ReviewDeps } from "../lib/agents/live/review/service";
import { approveProposal, getProposalDetail, listReviewQueue, openHandoff, rejectProposal, revalidateProposal, reviseProposal, runPostDecisionWork } from "../lib/agents/live/review/service";
import { approveNow, submitManual } from "./agents-human-review/cases-a";
import { BASE, CREATOR, createHarness, OWNER_A, QUOTE } from "./agents-human-review/fixtures";

globalThis.fetch = async () => {
  throw new Error("remote contact attempted");
};

type Harness = ReturnType<typeof createHarness>;

/** Deps whose next market (or creator) read pauses until release(); `entered` resolves once the read is parked. */
function barrier(h: Harness, which: "market" | "creator") {
  let armed = true;
  let entered!: () => void;
  let release!: () => void;
  const enteredP = new Promise<void>((r) => { entered = r; });
  const gate = new Promise<void>((r) => { release = r; });
  const facts = { ...h.deps.facts };
  if (which === "market") {
    const orig = h.deps.facts.market.bind(h.deps.facts);
    facts.market = async (a) => { const v = await orig(a); if (armed) { armed = false; entered(); await gate; } return v; };
  } else {
    const orig = h.deps.facts.creator.bind(h.deps.facts);
    facts.creator = async (a, w) => { const v = await orig(a, w); if (armed) { armed = false; entered(); await gate; } return v; };
  }
  const deps: ReviewDeps = { ...h.deps, facts };
  return { deps, entered: enteredP, release };
}

function ledger(h: Harness, proposalId: string, revision: number) {
  const s = h.store.snapshot();
  return {
    events: s.events.filter((e) => e.proposalId === proposalId && e.revision === revision).map((e) => e.action),
    validations: Object.values(s.validations).filter((v) => v.proposalId === proposalId && v.revision === revision).length,
    outbox: Object.values(s.outbox).filter((o) => o.proposalId === proposalId && o.revision === revision).length,
    rev: s.revisions[Object.keys(s.revisions).find((k) => s.revisions[k].proposalId === proposalId && s.revisions[k].revision === revision)!],
  };
}

async function settle<T>(p: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; status?: number; code?: string }> {
  try { return { ok: true, value: await p }; } catch (e) { const err = e as { status?: number; code?: string }; return { ok: false, status: err.status, code: err.code }; }
}

const checks: [string, () => Promise<void>][] = [];
const check = (name: string, fn: () => Promise<void>) => checks.push([name, fn]);
const handoffArgs = (revision = 1) => ({ revision, chainId: 46630, baseToken: BASE, quoteAsset: QUOTE, seedAmountRaw: null, wallet: CREATOR });
const detail = async (h: Harness, p: ReviewPrincipal, id: string, revision: number) => {
  const d = await getProposalDetail(h.deps, p, id, revision);
  if (d.requiresRevision) throw new Error("revision required");
  return d;
};

check("Stale revalidation cannot resurrect a superseded revision (revision 2 supersedes mid-flight)", async () => {
  const h = createHarness();
  const { proposalId } = await submitManual(h);
  const b = barrier(h, "market");
  const pending = settle(revalidateProposal(b.deps, h.reviewer(), proposalId, { revision: 1 }));
  await b.entered;
  const before = ledger(h, proposalId, 1);
  const next = await reviseProposal(h.deps, h.owner(OWNER_A), proposalId, { evidence: undefined, category: "stock_related" });
  assert.equal(next.revision, 2);
  const superseded = ledger(h, proposalId, 1);
  assert.equal(superseded.rev.lifecycle, "SUPERSEDED");
  b.release();
  const result = await pending;
  assert.equal(result.ok, false, "stale revalidation must abort");
  if (!result.ok) assert.equal(result.status, 409);
  const after = ledger(h, proposalId, 1);
  assert.equal(after.rev.lifecycle, "SUPERSEDED", "revision 1 stays SUPERSEDED");
  assert.equal(after.rev.stateVersion, superseded.rev.stateVersion);
  assert.deepEqual(after.events, superseded.events, "no stale audit event");
  assert.equal(after.validations, superseded.validations, "no stale validation");
  assert.equal(after.outbox, superseded.outbox, "no stale notification");
  assert.ok(before.events.length <= after.events.length);
  // Current revision stays reviewable when eligible.
  const r2 = await revalidateProposal(h.deps, h.reviewer(), proposalId, { revision: 2 }) as { lifecycle: string; signing: unknown };
  assert.equal(r2.lifecycle, "AWAITING_APPROVAL");
  assert.equal(r2.signing, null);
  const queue = await listReviewQueue(h.deps, h.reviewer(), { view: "needs_review", limit: 100 });
  assert.deepEqual(queue.rows.filter((r) => r.proposalId === proposalId).map((r) => r.revision), [2]);
  const approved = await approveNow(h, proposalId, 2);
  assert.equal(approved.decision, "APPROVED");
  assert.equal(approved.signing, null);
});

check("Approval of a superseded revision is blocked (supersession lands during the decision's fact read)", async () => {
  const h = createHarness();
  const { proposalId } = await submitManual(h);
  await revalidateProposal(h.deps, h.reviewer(), proposalId, { revision: 1 });
  const d = await detail(h, h.reviewer(), proposalId, 1);
  const b = barrier(h, "market");
  const pending = settle(approveProposal(b.deps, h.reviewer(), proposalId, { revision: 1, expectedVersion: d.stateVersion, evidenceDigest: d.evidenceDigest, validationId: d.latestValidation!.id, idempotencyKey: "race-approve" }));
  await b.entered;
  await reviseProposal(h.deps, h.owner(OWNER_A), proposalId, { category: "stock_related" });
  const mid = ledger(h, proposalId, 1);
  b.release();
  const result = await pending;
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 409);
  const after = ledger(h, proposalId, 1);
  assert.equal(after.rev.lifecycle, "SUPERSEDED");
  assert.equal(after.rev.decision, "PENDING");
  assert.ok(!after.events.includes("APPROVED"), "no APPROVED audit event");
  assert.deepEqual(after.events, mid.events);
  assert.equal(after.outbox, mid.outbox, "no post-decision work queued");
  // A fresh approval attempt on the superseded revision is also refused.
  const again = await settle(approveProposal(h.deps, h.reviewer(), proposalId, { revision: 1, expectedVersion: after.rev.stateVersion, evidenceDigest: d.evidenceDigest, validationId: d.latestValidation!.id, idempotencyKey: "race-approve-2" }));
  assert.equal(again.ok, false);
  if (!again.ok) assert.equal(again.status, 409);
});

check("Rejection of a superseded revision is blocked", async () => {
  const h = createHarness();
  const { proposalId } = await submitManual(h);
  await reviseProposal(h.deps, h.owner(OWNER_A), proposalId, { category: "stock_related" });
  const old = ledger(h, proposalId, 1);
  const res = await settle(rejectProposal(h.deps, h.reviewer(), proposalId, { revision: 1, expectedVersion: old.rev.stateVersion, idempotencyKey: "rej-old", reasonCode: "MARKET_NOT_SUITABLE", reason: "Quote liquidity is too thin." }));
  assert.equal(res.ok, false);
  if (!res.ok) { assert.equal(res.status, 409); assert.equal(res.code, "SUPERSEDED"); }
  const after = ledger(h, proposalId, 1);
  assert.equal(after.rev.lifecycle, "SUPERSEDED");
  assert.ok(!after.events.includes("REJECTED"));
  assert.equal(after.outbox, old.outbox);
});

check("Revalidation racing a rejection preserves the terminal state with no stale audit", async () => {
  const h = createHarness();
  const { proposalId } = await submitManual(h);
  await revalidateProposal(h.deps, h.reviewer(), proposalId, { revision: 1 });
  const b = barrier(h, "market");
  const pending = settle(revalidateProposal(b.deps, h.reviewer(), proposalId, { revision: 1 }));
  await b.entered;
  const d = await detail(h, h.reviewer(), proposalId, 1);
  const rejected = await rejectProposal(h.deps, h.reviewer(), proposalId, { revision: 1, expectedVersion: d.stateVersion, idempotencyKey: "rej-race", reasonCode: "MARKET_NOT_SUITABLE", reason: "Quote liquidity is too thin." }) as { decision: string; signing: unknown };
  assert.equal(rejected.decision, "REJECTED");
  const mid = ledger(h, proposalId, 1);
  b.release();
  const result = await pending;
  assert.equal(result.ok, false, "stale revalidation must abort after rejection");
  if (!result.ok) assert.equal(result.status, 409);
  const after = ledger(h, proposalId, 1);
  assert.equal(after.rev.lifecycle, "REJECTED");
  assert.equal(after.rev.decision, "REJECTED");
  assert.equal(after.rev.stateVersion, mid.rev.stateVersion);
  assert.deepEqual(after.events, mid.events, "no VALIDATION_* event after REJECTED");
  assert.equal(after.validations, mid.validations);
  assert.equal(after.outbox, mid.outbox);
});

check("Stale creator readiness cannot attach to a superseded approved revision; handoff and RC2 lock stay closed", async () => {
  const h = createHarness();
  h.permit();
  h.fundCreator();
  const { proposalId } = await submitManual(h);
  await approveNow(h, proposalId);
  const b = barrier(h, "creator");
  const pending = settle(revalidateProposal(b.deps, h.creator(), proposalId, { revision: 1 }));
  await b.entered;
  await reviseProposal(h.deps, h.owner(OWNER_A), proposalId, { category: "stock_related" });
  const mid = ledger(h, proposalId, 1);
  b.release();
  const result = await pending;
  assert.equal(result.ok, false);
  const after = ledger(h, proposalId, 1);
  assert.equal(after.rev.lifecycle, "SUPERSEDED");
  assert.equal(after.validations, mid.validations, "no stale CREATOR_READINESS record");
  assert.deepEqual(after.events, mid.events);
  assert.equal(after.outbox, mid.outbox, "no READINESS_CHANGED notification");
  const d1 = await detail(h, h.creator(), proposalId, 1);
  assert.notEqual(d1.readiness, "READY");
  const hand = await openHandoff(h.deps, h.creator(), proposalId, handoffArgs(1));
  assert.equal(hand.canSign, false);
  // RC2 hosted lock: creator readiness is LOCKED and no creator facts are read.
  const h2 = createHarness();
  h2.fundCreator();
  const p2 = (await submitManual(h2)).proposalId;
  await approveNow(h2, p2);
  const calls = h2.creatorCalls.length;
  const locked = await revalidateProposal(h2.deps, h2.creator(), p2, { revision: 1 }) as { readiness: string; validation: { creatorReady: boolean }; signing: unknown };
  assert.equal(locked.readiness, "LOCKED");
  assert.equal(locked.validation.creatorReady, false);
  assert.equal(locked.signing, null);
  assert.equal(h2.creatorCalls.length, calls);
  assert.equal((await openHandoff(h2.deps, h2.creator(), p2, handoffArgs(1))).canSign, false);
});

check("Readiness: a later structural refresh keeps a still-valid creator READY, then reports STALE when it expires", async () => {
  const h = createHarness();
  h.permit();
  h.fundCreator();
  const { proposalId } = await submitManual(h);
  await approveNow(h, proposalId);
  const c = await revalidateProposal(h.deps, h.creator(), proposalId, { revision: 1 }) as { readiness: string };
  assert.equal(c.readiness, "READY");
  h.advance(30_000);
  const r = await revalidateProposal(h.deps, h.reviewer(), proposalId, { revision: 1 }) as { readiness: string; validation: { purpose: string; creatorReady: boolean } };
  assert.equal(r.validation.purpose, "REFRESH");
  assert.equal(r.validation.creatorReady, false);
  assert.equal(r.readiness, "READY", "structural refresh does not erase still-valid creator readiness");
  assert.equal((await detail(h, h.reviewer(), proposalId, 1)).readiness, "READY");
  const row = (await listReviewQueue(h.deps, h.reviewer(), { view: "awaiting_creator", limit: 100 })).rows.find((x) => x.proposalId === proposalId);
  assert.equal(row?.readiness, "READY");
  h.advance(31_000);
  assert.equal((await detail(h, h.reviewer(), proposalId, 1)).readiness, "STALE", "expired creator readiness is never reused");
});

check("Readiness: structural refresh alone never yields READY; failed structure or lock overrides creator READY", async () => {
  const h = createHarness();
  h.permit();
  h.fundCreator();
  const { proposalId } = await submitManual(h);
  await approveNow(h, proposalId);
  const r = await revalidateProposal(h.deps, h.reviewer(), proposalId, { revision: 1 }) as { readiness: string };
  assert.equal(r.readiness, "NOT_CHECKED");
  await revalidateProposal(h.deps, h.creator(), proposalId, { revision: 1 });
  h.market.overrides = { canonical: false };
  const broken = await revalidateProposal(h.deps, h.reviewer(), proposalId, { revision: 1 }) as { readiness: string };
  assert.notEqual(broken.readiness, "READY");
  h.market.overrides = {};
  h.lock();
  const locked = await revalidateProposal(h.deps, h.reviewer(), proposalId, { revision: 1 }) as { readiness: string };
  assert.equal(locked.readiness, "LOCKED");
  // A blocked creator result is reported as BLOCKED, not READY.
  const h2 = createHarness();
  h2.permit();
  h2.fundCreator(CREATOR, { quoteBalance: "0" });
  const p2 = (await submitManual(h2)).proposalId;
  await approveNow(h2, p2);
  const blocked = await revalidateProposal(h2.deps, h2.creator(), p2, { revision: 1 }) as { readiness: string };
  assert.equal(blocked.readiness, "BLOCKED");
  h2.advance(10_000);
  assert.equal(((await revalidateProposal(h2.deps, h2.reviewer(), p2, { revision: 1 })) as { readiness: string }).readiness, "BLOCKED");
});

/* ------------------------------------------------ stale async writes (approve failure branch, worker) */

function workerItems(h: Harness, proposalId: string) {
  return Object.values(h.store.snapshot().outbox).filter((o) => o.proposalId === proposalId && o.recipientKind === "WORKER");
}
function notices(h: Harness, proposalId: string, revision: number) {
  return Object.values(h.store.snapshot().outbox).filter((o) => o.proposalId === proposalId && o.revision === revision && o.recipientKind !== "WORKER");
}

async function failingApprovalSetup() {
  const h = createHarness();
  const { proposalId } = await submitManual(h);
  await revalidateProposal(h.deps, h.reviewer(), proposalId, { revision: 1 });
  const d = await detail(h, h.reviewer(), proposalId, 1);
  h.market.overrides = { canonical: false }; // the decision-time structural check will fail
  const b = barrier(h, "market");
  const pending = settle(approveProposal(b.deps, h.reviewer(), proposalId, { revision: 1, expectedVersion: d.stateVersion, evidenceDigest: d.evidenceDigest, validationId: d.latestValidation!.id, idempotencyKey: "failing-approve" }));
  await b.entered;
  return { h, proposalId, d, b, pending };
}

check("Failed approval validation racing supersession writes nothing stale (409)", async () => {
  const { h, proposalId, b, pending } = await failingApprovalSetup();
  await reviseProposal(h.deps, h.owner(OWNER_A), proposalId, { category: "stock_related" });
  const mid = ledger(h, proposalId, 1);
  b.release();
  const result = await pending;
  assert.equal(result.ok, false);
  if (!result.ok) { assert.equal(result.status, 409, `got ${result.status} ${result.code}`); assert.equal(result.code, "REVISION_CHANGED"); }
  const after = ledger(h, proposalId, 1);
  assert.equal(after.rev.lifecycle, "SUPERSEDED");
  assert.deepEqual(after.events, mid.events, "no VALIDATION_FAILED on the superseded revision");
  assert.equal(after.validations, mid.validations, "no stale DECISION validation");
  assert.equal(after.outbox, mid.outbox);
});

check("Failed approval validation racing rejection writes nothing stale (409)", async () => {
  const { h, proposalId, d, b, pending } = await failingApprovalSetup();
  await rejectProposal(h.deps, h.reviewer(), proposalId, { revision: 1, expectedVersion: d.stateVersion, idempotencyKey: "rej-during-approve", reasonCode: "MARKET_NOT_SUITABLE", reason: "Quote liquidity is too thin." });
  const mid = ledger(h, proposalId, 1);
  b.release();
  const result = await pending;
  assert.equal(result.ok, false);
  if (!result.ok) { assert.equal(result.status, 409, `got ${result.status} ${result.code}`); assert.equal(result.code, "REVISION_CHANGED"); }
  const after = ledger(h, proposalId, 1);
  assert.equal(after.rev.decision, "REJECTED");
  assert.equal(after.rev.lifecycle, "REJECTED");
  assert.deepEqual(after.events, mid.events, "no VALIDATION_FAILED after REJECTED");
  assert.equal(after.validations, mid.validations);
});

check("Failed approval validation on an unchanged current revision is still recorded (422)", async () => {
  const { h, proposalId, b, pending } = await failingApprovalSetup();
  const mid = ledger(h, proposalId, 1);
  b.release();
  const result = await pending;
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 422);
  const after = ledger(h, proposalId, 1);
  assert.equal(after.events.length, mid.events.length + 1);
  assert.equal(after.events[after.events.length - 1], "VALIDATION_FAILED");
  assert.equal(after.rev.decision, "PENDING");
});

check("Post-decision worker racing supersession: no approval/readiness notices, item settled OBSOLETE once", async () => {
  const h = createHarness();
  h.permit();
  h.fundCreator();
  const { proposalId } = await submitManual(h);
  await approveNow(h, proposalId);
  const b = barrier(h, "market");
  const pending = runPostDecisionWork(b.deps);
  await b.entered;
  await reviseProposal(h.deps, h.owner(OWNER_A), proposalId, { category: "stock_related" });
  const mid = ledger(h, proposalId, 1);
  const midNotices = notices(h, proposalId, 1);
  assert.ok(midNotices.every((n) => n.eventType === "SUPERSEDED"), "only supersession notices so far");
  b.release();
  await pending;
  const after = ledger(h, proposalId, 1);
  assert.equal(after.validations, mid.validations, "no POST_DECISION validation on the superseded revision");
  const afterNotices = notices(h, proposalId, 1);
  assert.equal(afterNotices.length, midNotices.length, "no misleading approval or readiness notification");
  assert.ok(afterNotices.every((n) => n.eventType === "SUPERSEDED" && !/^Proposal approved/.test(n.message)));
  const items = workerItems(h, proposalId);
  assert.equal(items.length, 1);
  assert.equal(items[0].state, "OBSOLETE");
  // Retries neither reprocess nor duplicate.
  assert.deepEqual(await runPostDecisionWork(h.deps), []);
  assert.deepEqual(await runPostDecisionWork(h.deps), []);
  assert.equal(notices(h, proposalId, 1).length, midNotices.length);
  assert.equal(workerItems(h, proposalId)[0].attempts, items[0].attempts);
  assert.equal(ledger(h, proposalId, 1).rev.lifecycle, "SUPERSEDED");
});

check("Post-decision worker: obsolete item for a revision superseded before the run settles without notices", async () => {
  const h = createHarness();
  const { proposalId } = await submitManual(h);
  await approveNow(h, proposalId);
  await reviseProposal(h.deps, h.owner(OWNER_A), proposalId, { category: "stock_related" });
  const before = notices(h, proposalId, 1).length;
  const marketCalls = h.market.calls;
  await runPostDecisionWork(h.deps);
  assert.equal(h.market.calls, marketCalls, "no fact reads for obsolete work");
  assert.equal(notices(h, proposalId, 1).length, before);
  assert.equal(workerItems(h, proposalId)[0].state, "OBSOLETE");
});

check("Concurrent worker retries do not duplicate notifications", async () => {
  const h = createHarness();
  const { proposalId } = await submitManual(h);
  await approveNow(h, proposalId);
  const b = barrier(h, "market");
  const slow = runPostDecisionWork(b.deps);
  await b.entered;
  await runPostDecisionWork(h.deps);
  const once = notices(h, proposalId, 1);
  b.release();
  await slow;
  const after = notices(h, proposalId, 1);
  assert.equal(after.length, once.length, "second worker does not duplicate");
  assert.equal(new Set(after.map((n) => `${n.eventId}|${n.recipientId}|${n.channel}`)).size, after.length);
  const vals = Object.values(h.store.snapshot().validations).filter((v) => v.proposalId === proposalId && v.purpose === "POST_DECISION");
  assert.equal(vals.length, 1, "one POST_DECISION validation");
  assert.deepEqual(await runPostDecisionWork(h.deps), []);
  assert.equal(notices(h, proposalId, 1).length, once.length);
});

check("Valid current-revision worker completes: DONE, one approval notice set, never creatorReady, RC2 lock honest", async () => {
  const h = createHarness();
  const { proposalId } = await submitManual(h);
  await approveNow(h, proposalId);
  const calls = h.creatorCalls.length;
  const done = await runPostDecisionWork(h.deps);
  assert.equal(done.length, 1);
  assert.equal(workerItems(h, proposalId)[0].state, "DONE");
  const n = notices(h, proposalId, 1);
  assert.ok(n.length >= 2, "owner and creator wallet obligations queued");
  assert.ok(n.every((x) => x.eventType === "APPROVED" && x.message === "Proposal approved. Trading is locked in this preview."));
  assert.equal(h.creatorCalls.length, calls, "locked gate: no creator facts read");
  const v = Object.values(h.store.snapshot().validations).filter((x) => x.proposalId === proposalId && x.purpose === "POST_DECISION");
  assert.equal(v.length, 1);
  assert.equal(v[0].creatorReady, false);
  assert.equal(ledger(h, proposalId, 1).rev.decision, "APPROVED");
});

async function main() {
  let failed = 0;
  for (const [name, fn] of checks) {
    try {
      await fn();
      console.log(`PASS ${name}`);
    } catch (err) {
      failed += 1;
      console.log(`FAIL ${name}\n     ${(err instanceof Error ? err.message : String(err)).split("\n")[0]}`);
    }
  }
  console.log(`REVIEW CONCURRENCY CHECKS: ${checks.length - failed}/${checks.length}`);
  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
