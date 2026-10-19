import assert from "node:assert/strict";
import { qualifiesAsReviewer, reviewerAuthFailure } from "../../lib/agents/live/review/authority";
import { errorResult, handleReviewRequest } from "../../lib/agents/live/review/http";
import {
  approveProposal,
  expireDueRevisions,
  getProposalDetail,
  importLegacyProposal,
  listReviewQueue,
  rejectProposal,
  resolveOwnedResult,
  revalidateProposal,
  runPostDecisionWork,
  submitProposal,
} from "../../lib/agents/live/review/service";
import { APPROVAL_CONFIRMATION, REVISION_TTL_MS, SELF_REVIEW_MESSAGE } from "../../lib/agents/live/review/policy";
import type { ReviewPrincipal } from "../../lib/agents/live/review/authority";
import {
  action,
  BASE,
  BASE_2,
  CREATOR,
  createHarness,
  detailAs,
  evidence,
  expectReviewError,
  manualInput,
  OWNER_A,
  OWNER_B,
  PROPOSER,
  QUOTE,
  REVIEWER,
  REVIEWER_2,
  T0,
  type Harness,
} from "./fixtures";

export async function approveNow(h: Harness, proposalId: string, revision = 1, p: ReviewPrincipal = h.reviewer(), key?: string) {
  await revalidateProposal(h.deps, p, proposalId, { revision });
  const d = await detailAs(h, p, proposalId, revision);
  assert.ok(d.latestValidation, "validation required");
  return approveProposal(h.deps, p, proposalId, { revision, expectedVersion: d.stateVersion, evidenceDigest: d.evidenceDigest, validationId: d.latestValidation.id, idempotencyKey: key ?? `approve-${proposalId}-${revision}` }) as Promise<{ decision: string; eventId: string; stateVersion: number; signing: null; transaction: null }>;
}

export async function rejectNow(h: Harness, proposalId: string, revision = 1, p: ReviewPrincipal = h.reviewer(), reason = "Quote liquidity is too thin.", key?: string) {
  const d = await detailAs(h, p, proposalId, revision);
  return rejectProposal(h.deps, p, proposalId, { revision, expectedVersion: d.stateVersion, idempotencyKey: key ?? `reject-${proposalId}-${revision}`, reasonCode: "MARKET_NOT_SUITABLE", reason }) as Promise<{ decision: string; eventId: string }>;
}

export async function submitManual(h: Harness, ownerId = OWNER_A, overrides: Parameters<typeof manualInput>[0] = {}) {
  return submitProposal(h.deps, h.owner(ownerId), manualInput(overrides));
}

async function queueIds(h: Harness, view: Parameters<typeof listReviewQueue>[2]["view"] = "needs_review", p: ReviewPrincipal = h.reviewer()) {
  const page = await listReviewQueue(h.deps, p, { view, limit: 100 });
  return page.rows.map((r) => `${r.proposalId}#${r.revision}`);
}

export const casesA: [string, string, () => Promise<void>][] = [
  ["A01", "Public Scout, manual Builder and private scheduled submissions", async () => {
    const h = createHarness();
    h.publicSuggestions.set("s-pub", null);
    h.privateSources.set(`${OWNER_A}|def-1|run-1|s-priv`, { definitionVersion: "3", suggestionExpiresAt: null, scheduledSubmissionShared: true });
    const pub = await submitProposal(h.deps, h.anonymous(), manualInput({ sourceType: "PUBLIC_SCOUT", suggestionId: "s-pub", definitionId: "scout", runId: "scout-run-1" }));
    const manual = await submitManual(h);
    const priv = await submitProposal(h.deps, h.owner(OWNER_A), manualInput({ sourceType: "PRIVATE_SCHEDULED", definitionId: "def-1", runId: "run-1", suggestionId: "s-priv", scheduled: true, action: action({ baseToken: BASE_2 }) }));
    assert.equal(pub.proposalId, "suggestion:s-pub");
    assert.match(manual.proposalId, /^manual:/);
    assert.equal(priv.proposalId, "suggestion:s-priv");
    const again = await submitProposal(h.deps, h.anonymous(), manualInput({ sourceType: "PUBLIC_SCOUT", suggestionId: "s-pub" }));
    assert.equal(again.created, false);
    const reviewerP = h.reviewer();
    const m = await detailAs(h, reviewerP, manual.proposalId, 1);
    assert.equal(m.source.definitionId, null);
    assert.equal(m.source.runId, null);
    assert.equal(m.source.suggestionId, null);
    const p = await detailAs(h, reviewerP, priv.proposalId, 1);
    assert.deepEqual([p.source.sourceType, p.source.definitionId, p.source.definitionVersion, p.source.runId, p.source.suggestionId], ["PRIVATE_SCHEDULED", "def-1", "3", "run-1", "s-priv"]);
    const ids = await queueIds(h);
    for (const id of [pub.proposalId, manual.proposalId, priv.proposalId]) assert.equal(ids.filter((x) => x === `${id}#1`).length, 1, `${id} appears once`);
    await expectReviewError(submitManual(h, OWNER_A, { shareWithReviewers: false }), 400, "SHARING_CONSENT_REQUIRED");
    h.privateSources.set(`${OWNER_A}|def-2|run-2|s-2`, { definitionVersion: "1", suggestionExpiresAt: null, scheduledSubmissionShared: false });
    await expectReviewError(submitProposal(h.deps, h.owner(OWNER_A), manualInput({ sourceType: "PRIVATE_SCHEDULED", definitionId: "def-2", runId: "run-2", suggestionId: "s-2", scheduled: true })), 403, "SCHEDULED_SHARING_DISABLED");
  }],

  ["A02", "Anonymous, owner, creator and wrong-role admin are denied", async () => {
    const h = createHarness();
    const { proposalId } = await submitManual(h);
    const d = await detailAs(h, h.owner(OWNER_A), proposalId, 1);
    const envelope = { revision: 1, expectedVersion: d.stateVersion, evidenceDigest: d.evidenceDigest, validationId: "x", idempotencyKey: "k", reviewerWallet: REVIEWER, roles: ["SUPER_ADMIN"] };
    for (const p of [h.anonymous(), h.owner(OWNER_A), h.creator()]) {
      await expectReviewError(listReviewQueue(h.deps, p, {}), 401);
      await expectReviewError(approveProposal(h.deps, p, proposalId, envelope), 401);
      await expectReviewError(rejectProposal(h.deps, p, proposalId, { ...envelope, reasonCode: "POLICY", reason: "x" }), 401);
    }
    const risk = h.reviewer(REVIEWER, { RISK_MANAGER_ROLE: true, OPERATIONS_ROLE: true });
    await expectReviewError(listReviewQueue(h.deps, risk, {}), 403, "REVIEWER_ROLE_REQUIRED");
    await expectReviewError(approveProposal(h.deps, risk, proposalId, envelope), 403, "REVIEWER_ROLE_REQUIRED");
    // Body/query wallet claims are ignored by the HTTP handler: the principal comes only from the server.
    const viaHttp = await handleReviewRequest("POST", new URL(`http://x/api/agents/proposals/${encodeURIComponent(proposalId)}/approve?wallet=${REVIEWER}&role=SUPER_ADMIN`), envelope, h.anonymous(), h.deps);
    assert.equal(viaHttp?.status, 401);
    const queueViaHttp = await handleReviewRequest("GET", new URL(`http://x/api/agents/review/proposals?reviewer=${REVIEWER}`), undefined, h.owner(OWNER_A), h.deps);
    assert.equal(queueViaHttp?.status, 401);
    // A governance record id is not an Agents proposal.
    await expectReviewError(approveProposal(h.deps, h.reviewer(), "42", envelope), 404, "NOT_FOUND");
    assert.equal((await detailAs(h, h.owner(OWNER_A), proposalId, 1)).decision, "PENDING");
  }],

  ["A03", "Independent asset manager / super admin decisions use session attribution", async () => {
    const h = createHarness();
    const one = await submitManual(h);
    const two = await submitManual(h, OWNER_A, { action: action({ baseToken: BASE_2 }) });
    const am = h.reviewer(REVIEWER, { ASSET_MANAGER_ROLE: true });
    const sa = h.reviewer(REVIEWER_2, { DEFAULT_ADMIN_ROLE: true });
    const r1 = await approveNow(h, one.proposalId, 1, am);
    const r2 = await approveNow(h, two.proposalId, 1, sa);
    assert.equal(r1.decision, "APPROVED");
    assert.equal(r1.signing, null);
    assert.equal(r1.transaction, null);
    assert.equal(r2.decision, "APPROVED");
    const events = h.store.snapshot().events.filter((e) => e.action === "APPROVED");
    assert.equal(events.length, 2);
    const ev = events.find((e) => e.proposalId === one.proposalId)!;
    const auth = ev.authorization as { wallet: string; roles: { assetManager: boolean }; authority: { chainId: number; source: string }; sessionRef: string };
    assert.equal(auth.wallet, REVIEWER);
    assert.equal(auth.roles.assetManager, true);
    assert.equal(auth.authority.chainId, 46630);
    assert.equal(auth.authority.source, "ProtocolAccessManager");
    assert.ok(!JSON.stringify(auth).includes(`session-${REVIEWER}`), "session reference, not the session id");
    assert.equal(h.creatorCalls.length, 0, "no wallet/creator read during approval");
    const wrongChain = { ...am.reviewer!, authority: { ...am.reviewer!.authority, chainId: 1 } };
    assert.equal(qualifiesAsReviewer(wrongChain), false);
  }],

  ["A04", "Revoked role, expired session, wrong chain or role RPC outage fail closed", async () => {
    const h = createHarness();
    const { proposalId } = await submitManual(h);
    await revalidateProposal(h.deps, h.reviewer(), proposalId, { revision: 1 });
    const d = await detailAs(h, h.reviewer(), proposalId, 1);
    const envelope = { revision: 1, expectedVersion: d.stateVersion, evidenceDigest: d.evidenceDigest, validationId: d.latestValidation!.id, idempotencyKey: "k" };
    const revoked = h.reviewer(REVIEWER, {});
    await expectReviewError(approveProposal(h.deps, revoked, proposalId, envelope), 403, "REVIEWER_ROLE_REQUIRED");
    const wrongChain = h.reviewer();
    wrongChain.reviewer = { ...wrongChain.reviewer!, authority: { ...wrongChain.reviewer!.authority, chainId: 1 } };
    await expectReviewError(approveProposal(h.deps, wrongChain, proposalId, envelope), 403, "REVIEWER_ROLE_REQUIRED");
    assert.equal(reviewerAuthFailure(401, "EXPIRED_SESSION").code, "SESSION_EXPIRED");
    assert.equal(reviewerAuthFailure(401, undefined).status, 401);
    const outage = reviewerAuthFailure(503, undefined);
    assert.equal(outage.status, 503);
    assert.equal(outage.code, "REVIEWER_AUTHORITY_UNAVAILABLE");
    const mapped = errorResult(outage);
    assert.equal(mapped.status, 503);
    assert.ok(!("rows" in (mapped.body as object)), "an outage is not an empty queue");
    h.store.unavailable = true;
    const q = await handleReviewRequest("GET", new URL("http://x/api/agents/review/proposals"), undefined, h.reviewer(), h.deps);
    assert.equal(q?.status, 503);
    h.store.unavailable = false;
    assert.equal((await detailAs(h, h.reviewer(), proposalId, 1)).decision, "PENDING");
  }],

  ["A05", "Self-review denied; private records invisible across owners; staff sees submitted packets only", async () => {
    const h = createHarness();
    const { proposalId } = await submitManual(h);
    await revalidateProposal(h.deps, h.reviewer(), proposalId, { revision: 1 });
    const d = await detailAs(h, h.reviewer(), proposalId, 1);
    const envelope = { revision: 1, expectedVersion: d.stateVersion, evidenceDigest: d.evidenceDigest, validationId: d.latestValidation!.id, idempotencyKey: "k-self" };
    for (const self of [h.reviewer(CREATOR, { DEFAULT_ADMIN_ROLE: true }), h.reviewer(PROPOSER), h.reviewer(REVIEWER_2, { ASSET_MANAGER_ROLE: true }, OWNER_A)]) {
      const err = await expectReviewError(approveProposal(h.deps, self, proposalId, envelope), 403, "SELF_REVIEW");
      assert.equal(err.message, SELF_REVIEW_MESSAGE);
      await expectReviewError(rejectProposal(h.deps, self, proposalId, { ...envelope, reasonCode: "POLICY", reason: "Self" }), 403, "SELF_REVIEW");
    }
    // Cross-owner isolation: owner B cannot read, revalidate, decide or open owner A's private record by changing ids or params.
    h.privateSources.set(`${OWNER_A}|def-a|run-a|sug-a`, { definitionVersion: "1", suggestionExpiresAt: null, scheduledSubmissionShared: true });
    const priv = await submitProposal(h.deps, h.owner(OWNER_A), manualInput({ sourceType: "PRIVATE_SCHEDULED", definitionId: "def-a", runId: "run-a", suggestionId: "sug-a", action: action({ baseToken: BASE_2 }) }));
    const b = h.owner(OWNER_B);
    for (const id of [priv.proposalId, proposalId, "sug-a", "suggestion%3Asug-a", "def-a", "run-a"]) {
      await expectReviewError(getProposalDetail(h.deps, b, id, 1), 404, "NOT_FOUND");
      await expectReviewError(revalidateProposal(h.deps, b, id, { revision: 1 }), 404, "NOT_FOUND");
    }
    const http = await handleReviewRequest("GET", new URL(`http://x/api/agents/proposals/${encodeURIComponent(priv.proposalId)}?revision=1&owner=${encodeURIComponent(OWNER_A)}&ownerId=${encodeURIComponent(OWNER_A)}`), undefined, b, h.deps);
    assert.equal(http?.status, 404);
    const handoff = await handleReviewRequest("POST", new URL(`http://x/api/agents/proposals/${encodeURIComponent(priv.proposalId)}/handoff`), { revision: 1, chainId: 46630, baseToken: BASE_2, quoteAsset: QUOTE, wallet: CREATOR, ownerId: OWNER_A }, b, h.deps);
    assert.equal(handoff?.status, 404);
    await expectReviewError(approveProposal(h.deps, b, priv.proposalId, envelope), 401);
    await expectReviewError(rejectProposal(h.deps, b, priv.proposalId, { ...envelope, reasonCode: "POLICY", reason: "x" }), 401);
    assert.equal(await resolveOwnedResult(h.deps, b, { definitionId: "def-a", runId: "run-a", suggestionId: "sug-a" }), null);
    await expectReviewError(submitProposal(h.deps, b, manualInput({ sourceType: "PRIVATE_SCHEDULED", definitionId: "def-a", runId: "run-a", suggestionId: "sug-a" })), 404);
    await expectReviewError(submitProposal(h.deps, b, manualInput({ sourceType: "PUBLIC_SCOUT", suggestionId: "sug-a" })), 404);
    const bDetail = await detailAs(h, h.owner(OWNER_A), priv.proposalId, 1);
    assert.equal(bDetail.source.owned, true);
    // Unsubmitted legacy rows are not shared with staff.
    await importLegacyProposal(h.deps, { id: "legacy-1", suggestionId: null, status: "AWAITING_APPROVAL", approvalPolicy: "HUMAN_REVIEW", approvedBy: null, baseToken: BASE, baseSymbol: "PAIR", quoteAsset: QUOTE, quoteSymbol: "USDG", category: "other", createdAt: T0, expiresAt: new Date(T0.getTime() + REVISION_TTL_MS) });
    await expectReviewError(getProposalDetail(h.deps, h.reviewer(), "legacy-1", 1), 404);
    assert.ok(!(await queueIds(h, "all")).includes("legacy-1#1"));
    assert.ok(h.store.security.length > 0, "denied attempts go to the restricted security log");
    assert.ok(h.store.snapshot().events.every((e) => e.action !== "NOT_VISIBLE"), "not on the proposal timeline");
  }],

  ["A06", "Cursor pagination over >100 rows with identical timestamps, filters and concurrent rows", async () => {
    const h = createHarness();
    const ids: string[] = [];
    for (let i = 0; i < 130; i += 1) ids.push((await submitManual(h)).proposalId);
    const r = h.reviewer();
    const big = await listReviewQueue(h.deps, r, { limit: 500 });
    assert.equal(big.rows.length, 100, "max 100 per page");
    const def = await listReviewQueue(h.deps, r, {});
    assert.equal(def.rows.length, 25, "default 25");
    const page1 = await listReviewQueue(h.deps, r, { limit: 100 });
    assert.equal(page1.counts.needs_review, 130);
    assert.ok(page1.nextCursor);
    h.advance(1);
    for (let i = 0; i < 5; i += 1) await submitManual(h);
    const page2 = await listReviewQueue(h.deps, r, { limit: 100, cursor: page1.nextCursor });
    assert.equal(page2.nextCursor, null);
    const seen = [...page1.rows, ...page2.rows].map((x) => x.proposalId);
    assert.equal(seen.length, 130);
    assert.equal(new Set(seen).size, 130, "no duplicates");
    assert.deepEqual([...seen], [...ids].sort(), "stable order by id at identical timestamps; no omissions");
    assert.equal(page2.counts.needs_review, 130, "counts use the same snapshot");
    await expectReviewError(listReviewQueue(h.deps, r, { limit: 100, cursor: page1.nextCursor, category: "stock_related" }), 400, "CURSOR_FILTER_MISMATCH");
    const fresh = await listReviewQueue(h.deps, r, { limit: 100 });
    assert.equal(fresh.counts.needs_review, 135, "new rows appear after refresh");
  }],

  ["A07", "Outage versus empty; stale checks disable actions; GET never mutates", async () => {
    const h = createHarness();
    const empty = await handleReviewRequest("GET", new URL("http://x/api/agents/review/proposals"), undefined, h.reviewer(), h.deps);
    assert.equal(empty?.status, 200);
    assert.equal((empty?.body as { rows: unknown[] }).rows.length, 0);
    h.market.fail = true;
    const { proposalId } = await submitManual(h);
    const d = await detailAs(h, h.reviewer(), proposalId, 1);
    assert.equal(d.readiness, "UNAVAILABLE");
    assert.equal(d.allowedActions.approve.allowed, false);
    const q = await listReviewQueue(h.deps, h.reviewer(), {});
    assert.equal(q.rows.length, 1, "a failed read cannot make work disappear");
    assert.ok(q.rows[0].reasons.some((x) => x.includes("unavailable")));
    h.market.fail = false;
    await revalidateProposal(h.deps, h.reviewer(), proposalId, { revision: 1 });
    h.advance(61_000);
    const stale = await detailAs(h, h.reviewer(), proposalId, 1);
    assert.equal(stale.readiness, "STALE");
    assert.equal(stale.allowedActions.approve.allowed, false);
    h.advance(REVISION_TTL_MS);
    const before = JSON.stringify(h.store.snapshot());
    const expiredView = await detailAs(h, h.reviewer(), proposalId, 1);
    await listReviewQueue(h.deps, h.reviewer(), { view: "all" });
    assert.equal(expiredView.state, "EXPIRED", "effective expiry computed without side effects");
    assert.equal(JSON.stringify(h.store.snapshot()), before, "GET does not approve, expire or mark created");
    h.store.unavailable = true;
    const down = await handleReviewRequest("GET", new URL("http://x/api/agents/review/proposals"), undefined, h.reviewer(), h.deps);
    assert.equal(down?.status, 503);
  }],

  ["A08", "Exact run → suggestion → proposal/revision join with several suggestions per run", async () => {
    const h = createHarness();
    for (const s of ["s-1", "s-2", "s-3"]) h.privateSources.set(`${OWNER_A}|def-1|run-1|${s}`, { definitionVersion: "2", suggestionExpiresAt: null, scheduledSubmissionShared: true });
    const sub = async (s: string, base: string) => submitProposal(h.deps, h.owner(OWNER_A), manualInput({ sourceType: "PRIVATE_SCHEDULED", definitionId: "def-1", runId: "run-1", suggestionId: s, action: action({ baseToken: base }) }));
    await sub("s-1", BASE);
    const second = await sub("s-2", BASE_2);
    const joined = await resolveOwnedResult(h.deps, h.owner(OWNER_A), { definitionId: "def-1", runId: "run-1", suggestionId: "s-2" });
    assert.equal(joined?.proposalId, second.proposalId);
    assert.equal(joined?.revision, 1);
    assert.equal(joined?.decision, "PENDING");
    assert.equal(joined?.detailHref, `/agents/proposals/${encodeURIComponent(second.proposalId)}?revision=1`);
    await rejectNow(h, second.proposalId);
    const after = await resolveOwnedResult(h.deps, h.owner(OWNER_A), { definitionId: "def-1", runId: "run-1", suggestionId: "s-2" });
    assert.equal(after?.decision, "REJECTED", "actual persisted decision, not a placeholder RECORDED row");
    assert.equal(await resolveOwnedResult(h.deps, h.owner(OWNER_A), { definitionId: "def-1", runId: "run-1", suggestionId: "s-3" }), null, "unsubmitted suggestion has no fabricated proposal");
    const note = h.store.snapshot();
    const ownerNote = Object.values(note.outbox).find((o) => o.recipientId === OWNER_A && o.eventType === "REJECTED" && o.channel === "IN_APP");
    assert.equal(ownerNote?.destination, joined?.detailHref, "notification opens the exact revision");
  }],

  ["A09", "Structural review ignores reviewer funds; creator readiness uses only creator funds", async () => {
    const h = createHarness();
    h.permit();
    const { proposalId } = await submitManual(h);
    h.creatorFacts.set(REVIEWER, { baseBalance: "0", quoteBalance: "0", nativeGas: "0" });
    h.fundCreator(CREATOR);
    const approved = await approveNow(h, proposalId);
    assert.equal(approved.decision, "APPROVED", "unfunded reviewer can review");
    assert.ok(!h.creatorCalls.includes(REVIEWER), "reviewer funds never read");
    const { openHandoff } = await import("../../lib/agents/live/review/service");
    const ready = await openHandoff(h.deps, h.creator(), proposalId, { revision: 1, chainId: 46630, baseToken: BASE, quoteAsset: QUOTE, wallet: CREATOR });
    assert.equal(ready.kind, "READY");
    h.fundCreator(REVIEWER);
    h.creatorFacts.set(CREATOR, { baseBalance: "0", quoteBalance: "0", nativeGas: "1", allowances: [], simulation: "fail" });
    const blocked = await openHandoff(h.deps, h.creator(), proposalId, { revision: 1, chainId: 46630, baseToken: BASE, quoteAsset: QUOTE, wallet: CREATOR });
    assert.equal(blocked.kind, "BLOCKED");
    assert.match(blocked.message, /seed balance/i);
    assert.ok(h.creatorCalls.every((w) => w === CREATOR), "only the verified creator wallet is evaluated");
  }],

  ["A10", "Missing/failed prerequisites block with specific evidence; no fabricated defaults or merges", async () => {
    const faults: [string, Record<string, unknown>, string, "fail" | "unavailable"][] = [
      ["non-native token", { pairFiNative: false }, "pairfi-native", "fail"],
      ["native read missing", { pairFiNative: null }, "pairfi-native", "unavailable"],
      ["indexer missing", { indexedToken: null }, "indexed-token", "unavailable"],
      ["primary not graduated", { primaryStatus: "ACTIVE_CURVE" }, "primary-graduated", "fail"],
      ["quote paused", { quoteStatus: "PAUSED" }, "quote-active", "fail"],
      ["oracle unhealthy", { quoteOracleHealthy: false }, "quote-oracle", "fail"],
      ["unknown fee", { activationFee: null }, "activation-fee", "unavailable"],
      ["unknown target", { secondaryTarget: null }, "secondary-target", "unavailable"],
      ["stale source", { sources: [{ name: "indexer", freshAt: "2026-10-19T05:00:00.000Z", maxAgeMs: 60_000 }] }, "source-freshness", "unavailable"],
      ["unknown minimum seed", { minSeed: null }, "seed-requirement", "unavailable"],
      ["creator mismatch", { onchainCreator: "0xdead00000000000000000000000000000000dead" }, "creator-identity", "fail"],
      ["seed below minimum", { minSeed: "1000" }, "seed-requirement", "fail"],
      ["existing pair", { existingPairId: "9" }, "no-existing-pair", "fail"],
    ];
    for (const [label, overrides, checkId, state] of faults) {
      const h = createHarness();
      h.market.overrides = overrides;
      const { proposalId } = await submitManual(h);
      const d = await detailAs(h, h.reviewer(), proposalId, 1);
      const c = d.latestValidation!.structural.find((x) => x.id === checkId);
      assert.equal(c?.state, state, label);
      assert.equal(d.lifecycle, "ELIGIBILITY_CHECKED", label);
      assert.equal(d.allowedActions.approve.allowed, false, label);
      if (checkId === "activation-fee") assert.match(c!.detail, /never defaulted to zero/);
      await expectReviewError(approveProposal(h.deps, h.reviewer(), proposalId, { revision: 1, expectedVersion: d.stateVersion, evidenceDigest: d.evidenceDigest, validationId: d.latestValidation!.id, idempotencyKey: "k" }), 422, "DECISION_PREREQUISITES");
    }
    const h = createHarness();
    const self = await submitManual(h, OWNER_A, { action: action({ quoteAsset: BASE }) });
    const sd = await detailAs(h, h.reviewer(), self.proposalId, 1);
    assert.equal(sd.capability, "UNSUPPORTED_CREATION_GATEWAY", "self-pair is not creatable");
    const a = await submitManual(h, OWNER_A, { baseSymbol: "SAME" });
    const b = await submitManual(h, OWNER_A, { baseSymbol: "SAME", action: action({ baseToken: BASE_2 }) });
    const rows = (await listReviewQueue(h.deps, h.reviewer(), { limit: 100 })).rows.filter((r) => r.baseSymbol === "SAME");
    assert.equal(rows.length, 2, "same-symbol assets never merge");
    const exact = await listReviewQueue(h.deps, h.reviewer(), { search: BASE_2 });
    assert.deepEqual(exact.rows.map((r) => r.proposalId), [b.proposalId]);
    assert.notEqual(a.proposalId, b.proposalId);
    const cross = await submitManual(h, OWNER_A, { action: action({ chainId: 1 }) });
    assert.equal((await detailAs(h, h.reviewer(), cross.proposalId, 1)).capability, "UNSUPPORTED_CREATION_GATEWAY", "cross-chain identity is not remapped");
  }],

  ["A11", "Blocked pending proposal becomes reviewable after recovery without skipping review", async () => {
    const h = createHarness();
    h.market.fail = true;
    const { proposalId } = await submitManual(h);
    assert.equal((await detailAs(h, h.reviewer(), proposalId, 1)).lifecycle, "ELIGIBILITY_CHECKED");
    h.market.fail = false;
    await revalidateProposal(h.deps, h.owner(OWNER_A), proposalId, { revision: 1 });
    const d = await detailAs(h, h.reviewer(), proposalId, 1);
    assert.equal(d.lifecycle, "AWAITING_APPROVAL");
    assert.equal(d.decision, "PENDING", "recovery never approves");
    assert.equal(d.allowedActions.approve.allowed, true);
    assert.ok((await queueIds(h)).includes(`${proposalId}#1`));
  }],

  ["A12", "Approval records one decision, audit and durable post-decision work; no signing", async () => {
    const h = createHarness();
    const { proposalId } = await submitManual(h);
    const res = await approveNow(h, proposalId);
    assert.deepEqual([res.decision, res.signing, res.transaction], ["APPROVED", null, null]);
    const snap = h.store.snapshot();
    assert.equal(snap.events.filter((e) => e.action === "APPROVED").length, 1);
    const work = Object.values(snap.outbox).filter((o) => o.recipientKind === "WORKER");
    assert.equal(work.length, 1);
    assert.equal(work[0].state, "PENDING");
    const d = await detailAs(h, h.reviewer(), proposalId, 1);
    assert.equal(d.lifecycle, "AWAITING_CREATOR");
    assert.equal(d.signing, null);
    assert.equal(d.confirmation, APPROVAL_CONFIRMATION);
    h.market.fail = true;
    await runPostDecisionWork(h.deps);
    const msgs = Object.values(h.store.snapshot().outbox).filter((o) => o.recipientId === OWNER_A && o.channel === "IN_APP").map((o) => o.message);
    assert.ok(msgs.includes("Proposal approved. Current eligibility checks are unavailable."), msgs.join(" | "));
    assert.equal((await detailAs(h, h.reviewer(), proposalId, 1)).decision, "APPROVED", "validation failure never converts to rejection");
    const h2 = createHarness();
    const p2 = await submitManual(h2);
    await approveNow(h2, p2.proposalId);
    await runPostDecisionWork(h2.deps);
    assert.ok(Object.values(h2.store.snapshot().outbox).some((o) => o.message === "Proposal approved. Trading is locked in this preview."));
    await runPostDecisionWork(h2.deps);
    assert.equal(Object.values(h2.store.snapshot().outbox).filter((o) => o.recipientId === OWNER_A && o.channel === "IN_APP").length, 1, "worker is idempotent");
  }],

  ["A13", "Rejection validates the reason and does not depend on market RPC", async () => {
    const h = createHarness();
    const { proposalId } = await submitManual(h);
    const d = await detailAs(h, h.reviewer(), proposalId, 1);
    const base = { revision: 1, expectedVersion: d.stateVersion, idempotencyKey: "rk" };
    await expectReviewError(rejectProposal(h.deps, h.reviewer(), proposalId, { ...base, reasonCode: "POLICY", reason: "   " }), 400, "INVALID_REASON");
    await expectReviewError(rejectProposal(h.deps, h.reviewer(), proposalId, { ...base, reasonCode: "POLICY", reason: "x".repeat(281) }), 400, "INVALID_REASON");
    await expectReviewError(rejectProposal(h.deps, h.reviewer(), proposalId, { ...base, reason: "No code" }), 400, "INVALID_REASON");
    h.market.fail = true;
    const calls = h.market.calls;
    const ok = await rejectProposal(h.deps, h.reviewer(), proposalId, { ...base, reasonCode: "MARKET_NOT_SUITABLE", reason: "x".repeat(280) }) as { decision: string };
    assert.equal(ok.decision, "REJECTED");
    assert.equal(h.market.calls, calls, "no market read during rejection");
    const ownerView = await detailAs(h, h.owner(OWNER_A), proposalId, 1);
    assert.equal(ownerView.decisionRecord?.reason, "x".repeat(280));
    assert.ok(ownerView.notifications.some((n) => n.message.startsWith("Proposal rejected")));
  }],

  ["A14", "Concurrent approve/reject, double click, stale tab and lost response", async () => {
    const h = createHarness();
    const { proposalId } = await submitManual(h);
    await revalidateProposal(h.deps, h.reviewer(), proposalId, { revision: 1 });
    const d = await detailAs(h, h.reviewer(), proposalId, 1);
    const env = { revision: 1, expectedVersion: d.stateVersion, evidenceDigest: d.evidenceDigest, validationId: d.latestValidation!.id };
    const a = h.reviewer(REVIEWER);
    const b = h.reviewer(REVIEWER_2);
    const settled = await Promise.allSettled([
      approveProposal(h.deps, a, proposalId, { ...env, idempotencyKey: "a1" }),
      rejectProposal(h.deps, b, proposalId, { ...env, idempotencyKey: "b1", reasonCode: "POLICY", reason: "Conflicting" }),
    ]);
    const wins = settled.filter((s) => s.status === "fulfilled");
    const losses = settled.filter((s) => s.status === "rejected") as PromiseRejectedResult[];
    assert.equal(wins.length, 1);
    assert.equal(losses.length, 1);
    assert.equal((losses[0].reason as { status: number }).status, 409);
    const snap = h.store.snapshot();
    assert.equal(snap.events.filter((e) => e.action === "APPROVED" || e.action === "REJECTED").length, 1);
    const decided = Object.values(snap.revisions)[0];
    assert.ok(decided.decision === "APPROVED" ? decided.rejectionReason === null : decided.rejectionReason === "Conflicting", "no contradictory reviewer fields");
    const h2 = createHarness();
    const p2 = await submitManual(h2);
    await revalidateProposal(h2.deps, h2.reviewer(), p2.proposalId, { revision: 1 });
    const d2 = await detailAs(h2, h2.reviewer(), p2.proposalId, 1);
    const e2 = { revision: 1, expectedVersion: d2.stateVersion, evidenceDigest: d2.evidenceDigest, validationId: d2.latestValidation!.id, idempotencyKey: "dbl" };
    const r = h2.reviewer();
    const [x, y] = await Promise.all([approveProposal(h2.deps, r, p2.proposalId, e2), approveProposal(h2.deps, r, p2.proposalId, e2)]) as { eventId: string }[];
    assert.equal(x.eventId, y.eventId, "double click returns the same committed decision");
    const lost = await approveProposal(h2.deps, r, p2.proposalId, e2) as { eventId: string };
    assert.equal(lost.eventId, x.eventId, "lost response recovered with the same key");
    await expectReviewError(approveProposal(h2.deps, r, p2.proposalId, { ...e2, expectedVersion: d2.stateVersion + 5 }), 409, "IDEMPOTENCY_CONFLICT");
    await expectReviewError(approveProposal(h2.deps, r, p2.proposalId, { ...e2, idempotencyKey: "stale-tab" }), 409, "VERSION_CONFLICT");
    assert.equal(Object.values(h2.store.snapshot().outbox).filter((o) => o.recipientKind === "WORKER").length, 1, "no duplicate notification work");
  }],

  ["A15", "Injected persistence failure rolls back the whole decision; retry stays safe", async () => {
    for (const point of ["decision.state", "decision.suggestion", "decision.audit", "decision.outbox"]) {
      for (const op of ["approve", "reject"] as const) {
        const h = createHarness();
        h.publicSuggestions.set("s-1", null);
        const { proposalId } = await submitProposal(h.deps, h.anonymous(), manualInput({ sourceType: "PUBLIC_SCOUT", suggestionId: "s-1" }));
        await revalidateProposal(h.deps, h.reviewer(), proposalId, { revision: 1 });
        const d = await detailAs(h, h.reviewer(), proposalId, 1);
        const env = { revision: 1, expectedVersion: d.stateVersion, evidenceDigest: d.evidenceDigest, validationId: d.latestValidation!.id, idempotencyKey: `k-${op}`, reasonCode: "POLICY", reason: "Policy" };
        const before = JSON.stringify(h.store.snapshot());
        h.store.failAt.add(point);
        const call = () => (op === "approve" ? approveProposal(h.deps, h.reviewer(), proposalId, env) : rejectProposal(h.deps, h.reviewer(), proposalId, env));
        await assert.rejects(call());
        assert.equal(JSON.stringify(h.store.snapshot()), before, `${op} at ${point} left no partial write`);
        h.store.failAt.clear();
        const ok = await call() as { decision: string };
        assert.equal(ok.decision, op === "approve" ? "APPROVED" : "REJECTED");
        assert.equal(h.store.snapshot().suggestions["s-1"], op === "approve" ? "AWAITING_CREATOR" : "REJECTED");
      }
    }
  }],

  ["A16", "Server-time expiry boundary at commit; no extension; terminal states", async () => {
    const h = createHarness();
    const { proposalId } = await submitManual(h);
    const expiresAt = (await detailAs(h, h.reviewer(), proposalId, 1)).expiresAt;
    assert.equal(Date.parse(expiresAt), T0.getTime() + REVISION_TTL_MS);
    h.setClock(new Date(Date.parse(expiresAt) - 1));
    const ok = await approveNow(h, proposalId);
    assert.equal(ok.decision, "APPROVED", "just before expiry");
    assert.equal((await detailAs(h, h.reviewer(), proposalId, 1)).expiresAt, expiresAt, "approval does not extend expiry");
    const h2 = createHarness();
    const p2 = await submitManual(h2);
    await revalidateProposal(h2.deps, h2.reviewer(), p2.proposalId, { revision: 1 });
    const d2 = await detailAs(h2, h2.reviewer(), p2.proposalId, 1);
    h2.setClock(new Date(Date.parse(d2.expiresAt)));
    const env = { revision: 1, expectedVersion: d2.stateVersion, evidenceDigest: d2.evidenceDigest, validationId: d2.latestValidation!.id, idempotencyKey: "k", reasonCode: "POLICY", reason: "Late" };
    await expectReviewError(approveProposal(h2.deps, h2.reviewer(), p2.proposalId, env), 410, "EXPIRED");
    await expectReviewError(rejectProposal(h2.deps, h2.reviewer(), p2.proposalId, env), 410, "EXPIRED");
    await expectReviewError(revalidateProposal(h2.deps, h2.reviewer(), p2.proposalId, { revision: 1 }), 410, "EXPIRED");
    assert.equal((await listReviewQueue(h2.deps, h2.reviewer(), { view: "expired" })).rows.length, 1, "stale queue computes expiry from server time");
    const expired = await expireDueRevisions(h2.deps);
    assert.deepEqual(expired, [`${p2.proposalId}#1`]);
    assert.deepEqual(await expireDueRevisions(h2.deps), [], "idempotent");
    const h3 = createHarness();
    const p3 = await submitManual(h3);
    await revalidateProposal(h3.deps, h3.reviewer(), p3.proposalId, { revision: 1 });
    const d3 = await detailAs(h3, h3.reviewer(), p3.proposalId, 1);
    h3.setClock(new Date(Date.parse(d3.expiresAt) - 10));
    h3.market.onRead = () => h3.setClock(new Date(Date.parse(d3.expiresAt) + 1));
    await expectReviewError(approveProposal(h3.deps, h3.reviewer(), p3.proposalId, { revision: 1, expectedVersion: d3.stateVersion, evidenceDigest: d3.evidenceDigest, validationId: d3.latestValidation!.id, idempotencyKey: "k" }), 410, "EXPIRED");
    assert.equal((await detailAs(h3, h3.reviewer(), p3.proposalId, 1)).decision, "PENDING", "expiry during validation blocks commit");
    const h4 = createHarness();
    h4.publicSuggestions.set("s-short", new Date(T0.getTime() + 3_600_000).toISOString());
    const p4 = await submitProposal(h4.deps, h4.anonymous(), manualInput({ sourceType: "PUBLIC_SCOUT", suggestionId: "s-short" }));
    assert.equal((await detailAs(h4, h4.reviewer(), p4.proposalId, 1)).expiresAt, new Date(T0.getTime() + 3_600_000).toISOString(), "earlier of suggestion expiry and 24h");
    await rejectNow(h4, p4.proposalId);
    await expectReviewError(revalidateProposal(h4.deps, h4.reviewer(), p4.proposalId, { revision: 1 }), 409, "REVISION_CLOSED");
    const reopened = await detailAs(h4, h4.reviewer(), p4.proposalId, 1);
    assert.equal(reopened.allowedActions.approve.allowed, false, "rejected revision stays terminal");
    void evidence;
    void CREATOR;
  }],
];
