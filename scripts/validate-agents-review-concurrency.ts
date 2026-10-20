/**
 * Agents human review: revision concurrency and readiness truthfulness.
 * Deterministic interleavings use explicit async barriers placed inside the fact readers (no sleeps, no timers):
 * an operation is paused after its async reads and before its committing transaction, a competing operation runs
 * to completion, then the paused operation resumes. Any network call fails the run.
 */
import assert from "node:assert/strict";
import type { ReviewPrincipal } from "../lib/agents/live/review/authority";
import type { ReviewDeps } from "../lib/agents/live/review/service";
import { approveProposal, getProposalDetail, listReviewQueue, openHandoff, rejectProposal, revalidateProposal, reviseProposal } from "../lib/agents/live/review/service";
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
