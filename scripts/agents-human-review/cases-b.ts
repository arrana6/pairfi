import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reviewExecutionGate } from "../../lib/agents/live/review/execution-gate";
import { handleReviewRequest, reviewOperation } from "../../lib/agents/live/review/http";
import {
  approveProposal,
  deliverReviewNotifications,
  executeCreatorSteps,
  getProposalDetail,
  importLegacyProposal,
  listCreatorPackets,
  listReviewQueue,
  observeExistingPair,
  openHandoff,
  reconcileExecution,
  rejectProposal,
  revalidateProposal,
  reviseProposal,
  runPostDecisionWork,
  submitProposal,
  MAX_EMAIL_ATTEMPTS,
  handoffPath,
} from "../../lib/agents/live/review/service";
import { HOSTED_LOCK_MESSAGE, LINK_MISMATCH_MESSAGE, REVISION_TTL_MS, UNSUPPORTED_LABEL } from "../../lib/agents/live/review/policy";
import { approveNow, rejectNow, submitManual } from "./cases-a";
import { hostedWriteBlocked, stampHostedConfigResponse, tradingPathLocked } from "../../lib/preview/hosted-trading-lock";
import {
  action,
  BASE,
  BASE_2,
  CREATOR,
  CREATOR_2,
  CREATOR_ACCOUNT,
  createHarness,
  detailAs,
  expectReviewError,
  FACTORY,
  manualInput,
  OWNER_A,
  QUOTE,
  QUOTE_2,
  REVIEWER,
  T0,
  walletDriver,
  type Harness,
} from "./fixtures";

const root = new URL("../../", import.meta.url);
const source = (path: string) => readFileSync(new URL(path, root), "utf8");
const handoffArgs = (overrides: Record<string, unknown> = {}) => ({ revision: 1, chainId: 46630, baseToken: BASE, quoteAsset: QUOTE, wallet: CREATOR, ...overrides });

async function approvedFunded(h: Harness, overrides: Parameters<typeof manualInput>[0] = {}) {
  h.permit();
  h.fundCreator();
  const { proposalId } = await submitManual(h, OWNER_A, overrides);
  await approveNow(h, proposalId);
  return proposalId;
}

export const casesB: [string, string, () => Promise<void>][] = [
  ["A17", "Material changes need a new revision; fee above ceiling blocks; lower fee revalidates", async () => {
    const h = createHarness();
    const proposalId = await approvedFunded(h);
    const digest = (await detailAs(h, h.reviewer(), proposalId, 1)).actionDigest;
    h.market.overrides = { activationFee: "50" };
    await revalidateProposal(h.deps, h.creator(), proposalId, { revision: 1 });
    const high = await detailAs(h, h.reviewer(), proposalId, 1);
    assert.equal(high.state, "INVALIDATED", "fee above the reviewed ceiling blocks the old approval");
    assert.equal((await openHandoff(h.deps, h.creator(), proposalId, handoffArgs())).canSign, false);
    h.market.overrides = { activationFee: "3" };
    await revalidateProposal(h.deps, h.creator(), proposalId, { revision: 1 });
    const low = await detailAs(h, h.reviewer(), proposalId, 1);
    assert.equal(low.state, "APPROVED");
    assert.equal(low.actionDigest, digest, "approved content not rewritten");
    assert.equal((await openHandoff(h.deps, h.creator(), proposalId, handoffArgs())).kind, "READY");
    for (const change of [{ seedAmountRaw: "30" }, { quoteAsset: QUOTE_2 }, { creator: CREATOR_2 }, { factory: "0xfac0000000000000000000000000000000000009" }]) {
      const hh = createHarness();
      const id = await approvedFunded(hh);
      const next = await reviseProposal(hh.deps, hh.owner(OWNER_A), id, { action: change });
      assert.equal(next.revision, 2);
      const old = await detailAs(hh, hh.reviewer(), id, 1);
      assert.equal(old.decision, "APPROVED", "old decision stays attached to the old revision");
      assert.equal(old.superseded, true);
      assert.equal(old.state, "INVALIDATED");
      const fresh = await detailAs(hh, hh.reviewer(), id, 2);
      assert.equal(fresh.decision, "PENDING", JSON.stringify(change));
      assert.equal((await openHandoff(hh.deps, hh.creator(), id, handoffArgs())).canSign, false, "old approval cannot authorize the new action");
      await expectReviewError(approveProposal(hh.deps, hh.reviewer(), id, { revision: 1, expectedVersion: old.stateVersion, evidenceDigest: old.evidenceDigest, validationId: old.latestValidation!.id, idempotencyKey: "again" }), 409);
    }
  }],

  ["A18", "Reorg, stale validation, restored tab and account/network changes invalidate readiness", async () => {
    const h = createHarness();
    const proposalId = await approvedFunded(h);
    const ready = await openHandoff(h.deps, h.creator(), proposalId, handoffArgs());
    assert.equal(ready.kind, "READY");
    const snap = h.store.snapshot();
    const v = Object.values(snap.validations).find((x) => x.id === (ready as { validationId: string }).validationId)!;
    assert.ok(v.blockNumber && v.blockHash && v.sourceTimes.indexer, "snapshot records block/hash and source times");
    h.market.overrides = { canonical: false };
    const reorg = await openHandoff(h.deps, h.creator(), proposalId, handoffArgs());
    assert.equal(reorg.canSign, false, "reorg invalidates immediately, no cached green badge");
    h.market.overrides = {};
    h.creatorFacts.set(CREATOR, { ...h.creatorFacts.get(CREATOR), walletChainId: 1 });
    const wrongNet = await openHandoff(h.deps, h.creator(), proposalId, handoffArgs());
    assert.equal(wrongNet.canSign, false);
    assert.match(wrongNet.message, /network/i);
    h.fundCreator();
    const otherAccount = await openHandoff(h.deps, h.creator(), proposalId, handoffArgs({ wallet: CREATOR_2 }));
    assert.equal(otherAccount.canSign, false);
    assert.equal(otherAccount.message, "Connect creator wallet.");
    h.advance(61_000);
    const restored = await detailAs(h, h.creator(), proposalId, 1);
    assert.equal(restored.readiness, "STALE", "restored tab shows stale readiness");
    const again = await openHandoff(h.deps, h.creator(), proposalId, handoffArgs());
    assert.equal(again.kind, "READY", "handler always refreshes authoritative checks");
  }],

  ["A19", "Creator without a verified account: Creator contact pending; later proof binds only that packet", async () => {
    const h = createHarness();
    const { proposalId } = await submitManual(h);
    const other = await submitManual(h, OWNER_A, { action: action({ baseToken: BASE_2, creator: CREATOR_2 }) });
    await approveNow(h, proposalId);
    await approveNow(h, other.proposalId);
    await runPostDecisionWork(h.deps);
    const out = Object.values(h.store.snapshot().outbox);
    const pending = out.filter((o) => o.recipientId === `wallet:${CREATOR}` && o.state === "CONTACT_PENDING");
    assert.equal(pending.length, 1);
    assert.ok(out.some((o) => o.recipientId === OWNER_A && o.proposalId === proposalId), "owner notified separately");
    assert.ok(!out.some((o) => o.recipientId === OWNER_A && o.state === "DELIVERED" && o.recipientKind !== "OWNER"), "owner notification is not creator delivery");
    const reviewerView = await detailAs(h, h.reviewer(), proposalId, 1);
    assert.ok(reviewerView.notifications.some((n) => n.state === "CONTACT_PENDING"));
    const packets = await listCreatorPackets(h.deps, h.creator([CREATOR], CREATOR_ACCOUNT));
    assert.deepEqual(packets.map((p) => p.proposalId), [proposalId], "only that creator's packet");
    const after = Object.values(h.store.snapshot().outbox);
    assert.equal(after.find((o) => o.id === pending[0].id)?.state, "BOUND");
    assert.ok(after.some((o) => o.recipientId === CREATOR_ACCOUNT && o.proposalId === proposalId && o.recipientKind === "CREATOR_ACCOUNT"));
    assert.ok(!after.some((o) => o.recipientId === CREATOR_ACCOUNT && o.proposalId === other.proposalId));
    assert.deepEqual(await listCreatorPackets(h.deps, h.creator([CREATOR_2.replace("2", "3")], "privy:other")), []);
    h.advance(REVISION_TTL_MS);
    const late = await listCreatorPackets(h.deps, h.creator([CREATOR], CREATOR_ACCOUNT));
    assert.equal(late[0].actionAvailable, false, "expired historical item without an action");
  }],

  ["A20", "One inbox row per event/recipient; honest email states; bounded retries; opt-out", async () => {
    const h = createHarness();
    const { proposalId } = await submitManual(h, CREATOR_ACCOUNT, { proposerWallet: null });
    await approveNow(h, proposalId);
    await runPostDecisionWork(h.deps);
    await listCreatorPackets(h.deps, h.creator([CREATOR], CREATOR_ACCOUNT));
    await deliverReviewNotifications(h.deps);
    await deliverReviewNotifications(h.deps);
    const out = Object.values(h.store.snapshot().outbox).filter((o) => o.recipientKind !== "WORKER");
    const inApp = out.filter((o) => o.recipientId === CREATOR_ACCOUNT && o.channel === "IN_APP");
    assert.equal(inApp.length, 1, "same account owner+creator gets one inbox row per event");
    const mail = out.find((o) => o.channel === "EMAIL")!;
    assert.equal(mail.state, "UNAVAILABLE", "no provider: unavailable");
    assert.equal(mail.attempts, 0, "no attempts consumed without a provider");
    const h2 = createHarness();
    const p2 = await submitManual(h2);
    await rejectNow(h2, p2.proposalId);
    h2.email.mode = "fail";
    for (let i = 0; i < MAX_EMAIL_ATTEMPTS + 3; i += 1) { await deliverReviewNotifications(h2.deps); h2.advance(61_000); }
    const failed = Object.values(h2.store.snapshot().outbox).find((o) => o.channel === "EMAIL")!;
    assert.equal(failed.state, "FAILED");
    assert.equal(failed.attempts, MAX_EMAIL_ATTEMPTS, "bounded retries");
    assert.equal((await detailAs(h2, h2.reviewer(), p2.proposalId, 1)).decision, "REJECTED", "delivery failure never changes the decision");
    assert.ok(Object.values(h2.store.snapshot().outbox).some((o) => o.channel === "IN_APP" && o.state === "AVAILABLE"), "in-app record kept");
    const h3 = createHarness();
    const p3 = await submitManual(h3);
    await rejectNow(h3, p3.proposalId);
    h3.email.mode = "ok";
    await Promise.all([deliverReviewNotifications(h3.deps), deliverReviewNotifications(h3.deps)]);
    assert.equal(h3.emailLog.length, 1, "lease prevents duplicate sends");
    await deliverReviewNotifications(h3.deps);
    assert.equal(h3.emailLog.length, 1, "delivered rows are not resent");
    const h4 = createHarness();
    const p4 = await submitManual(h4);
    await rejectNow(h4, p4.proposalId);
    h4.email.mode = "ok";
    h4.email.optOut.add(OWNER_A);
    await deliverReviewNotifications(h4.deps);
    assert.equal(h4.emailLog.length, 0);
    assert.equal(Object.values(h4.store.snapshot().outbox).find((o) => o.channel === "EMAIL")?.state, "UNAVAILABLE");
  }],

  ["A21", "Delayed notification opens its exact historical revision with current validity", async () => {
    const h = createHarness();
    const proposalId = await approvedFunded(h);
    await runPostDecisionWork(h.deps);
    const note = Object.values(h.store.snapshot().outbox).find((o) => o.recipientId === OWNER_A && o.channel === "IN_APP" && o.eventType === "APPROVED")!;
    assert.equal(note.destination, `/agents/proposals/${encodeURIComponent(proposalId)}?revision=1`);
    await reviseProposal(h.deps, h.owner(OWNER_A), proposalId, { action: { seedAmountRaw: "25" } });
    await rejectNow(h, proposalId, 2);
    const historical = await detailAs(h, h.owner(OWNER_A), proposalId, 1);
    assert.equal(historical.revision, 1, "not silently the latest revision");
    assert.equal(historical.superseded, true);
    assert.ok(historical.successorHref?.includes("revision=2"));
    assert.equal(historical.allowedActions.openAction.allowed, false);
    assert.equal(historical.links.handoff, null, "no stale signing CTA");
    const unrevisioned = await getProposalDetail(h.deps, h.owner(OWNER_A), proposalId, null);
    assert.equal(unrevisioned.requiresRevision, true);
    const h2 = createHarness();
    const p2 = await approvedFunded(h2);
    h2.advance(REVISION_TTL_MS);
    const exp = await detailAs(h2, h2.creator(), p2, 1);
    assert.equal(exp.state, "EXPIRED");
    assert.equal(exp.links.handoff, null);
  }],

  ["A22", "Tampered token/quote/revision/chain/seed links are blocked; provenance stays revision-bound", async () => {
    const h = createHarness();
    const proposalId = await approvedFunded(h);
    for (const tamper of [{ baseToken: BASE_2 }, { quoteAsset: QUOTE_2 }, { chainId: 1 }, { seedAmountRaw: "999" }]) {
      const r = await openHandoff(h.deps, h.creator(), proposalId, handoffArgs(tamper));
      assert.equal(r.kind, "MISMATCH", JSON.stringify(tamper));
      assert.equal(r.message, LINK_MISMATCH_MESSAGE);
      assert.equal(r.canSign, false);
      assert.equal(r.plan, null);
    }
    await expectReviewError(openHandoff(h.deps, h.creator(), proposalId, handoffArgs({ revision: 7 })), 404);
    const legacy = await openHandoff(h.deps, h.creator(), proposalId, handoffArgs({ revision: null }));
    assert.equal(legacy.kind, "REVISION_REQUIRED");
    const rev = (await detailAs(h, h.creator(), proposalId, 1));
    const href = handoffPath({ proposalId, revision: 1, action: rev.action });
    assert.match(href, /revision=1/);
    assert.match(href, /chainId=46630/);
    const ui = source("components/secondary-pair-handoff.tsx");
    assert.match(ui, /canSign=\{false\}/, "proposal-backed form never enables signing from a remote link");
    assert.match(ui, /identityMatches/);
    assert.match(ui, /LINK_MISMATCH_COPY/);
    assert.match(ui, /This link does not match the reviewed proposal/);
    assert.match(ui, /\/api\/agents\/proposals\/\$\{encodeURIComponent\(proposalId\)\}\/handoff/);
    assert.doesNotMatch(ui, /pair-builder\/\$\{/, "no longer trusts a non-null pair-builder secondaryPairHref");
  }],

  ["A23", "Hosted RC2 lock: zero simulation, allowance, signer or write calls even for a funded approved creator", async () => {
    const gates = [
      reviewExecutionGate({ VERCEL: "1", PAIRFI_REVIEW_EXECUTION_PERMITTED: "1" }, { previewLockTrading: false }),
      reviewExecutionGate({ PAIRFI_HOSTED_PREVIEW: "true", PAIRFI_REVIEW_EXECUTION_PERMITTED: "1" }),
      reviewExecutionGate({ PAIRFI_PREVIEW_LOCK_TRADING: "true", PAIRFI_REVIEW_EXECUTION_PERMITTED: "1" }),
      reviewExecutionGate({ PAIRFI_REVIEW_EXECUTION_PERMITTED: "1" }, null),
      reviewExecutionGate({ PAIRFI_REVIEW_EXECUTION_PERMITTED: "1" }, {}),
      reviewExecutionGate({}),
    ];
    assert.ok(gates.every((g) => g.state === "LOCKED"), "hosted, upstream false/missing and unconfigured all lock");
    const h = createHarness();
    h.fundCreator();
    const { proposalId } = await submitManual(h);
    await approveNow(h, proposalId);
    h.lock();
    const before = h.creatorCalls.length;
    const locked = await openHandoff(h.deps, h.creator(), proposalId, handoffArgs());
    assert.equal(locked.kind, "LOCKED");
    assert.equal(locked.message, HOSTED_LOCK_MESSAGE);
    assert.equal(locked.plan, null);
    const direct = await handleReviewRequest("POST", new URL(`http://x/api/agents/proposals/${encodeURIComponent(proposalId)}/handoff`), handoffArgs(), h.creator(), h.deps);
    assert.equal((direct?.body as { kind: string }).kind, "LOCKED", "direct handler invocation stays locked");
    const { driver, calls } = walletDriver(h);
    const exec = await executeCreatorSteps(h.deps, h.creator(), proposalId, 1, driver);
    assert.equal(exec.outcome, "LOCKED");
    assert.equal(calls.length, 0, "no account, simulation, allowance or write call");
    assert.equal(h.creatorCalls.length, before, "no creator allowance/balance reads while locked");
    // RC2 shared helper is the only panel lock: it must be imported, fed the config flag, and guard every write.
    const panel = source("components/add-pair-panel.tsx");
    assert.match(panel, /import \{ tradingPathLocked \} from "@\/lib\/preview\/hosted-trading-lock";/);
    assert.match(panel, /const previewLocked = tradingPathLocked\(config\?\.previewLockTrading\);/);
    assert.doesNotMatch(panel, /previewLockTrading !== false|hostedLocked/, "no inline lock expression replaces the helper");
    const launchAt = panel.indexOf("const launch = async () => {");
    assert.ok(launchAt > 0, "launch handler present");
    const launchBody = panel.slice(launchAt, panel.indexOf("\n  };", launchAt));
    const statements = launchBody.split("\n").slice(1).map((l) => l.trim()).filter((l) => l && !l.startsWith("//"));
    assert.match(statements[0], /^if \(previewLocked \|\| !canSign \|\|.*\) return;$/, "the lock guard is the first statement of launch()");
    const guardAt = launchBody.indexOf("if (previewLocked");
    const feeGuardAt = launchBody.indexOf('if (typeof activationFee !== "bigint") return;');
    assert.ok(feeGuardAt > guardAt, "unknown activation fee guard present after the lock guard");
    for (const write of ["tx.run(", "functionName:"]) {
      const at = launchBody.indexOf(write);
      assert.ok(at > feeGuardAt, `${write} only after the lock and fee guards`);
    }
    assert.equal(panel.split("tx.run(").length - 1, 1, "launch() is the only write entry point in the panel");
    assert.ok(panel.indexOf("tx.run(") > launchAt && panel.indexOf("tx.run(") < launchAt + launchBody.length, "tx.run lives inside launch()");
    assert.doesNotMatch(panel, /writeContract|simulateContract|sendTransaction|signTypedData|useWriteContract|useSimulateContract/, "no direct simulate/sign/broadcast in the panel");
    assert.match(panel, /disabled=\{previewLocked \|\| typeof activationFee !== "bigint" \|\|/, "button disabled under lock and unknown fee");
    assert.match(panel, /previewLocked \? "Secondary pair locked in this preview"/);
    assert.match(panel, /Secondary pair signing is locked in this preview\./);
    // Behaviour of the helper: hosted config can never unlock, and the hosted config route forces the flag on.
    for (const hostedEnv of [{ VERCEL: "1" }, { NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK: "1" }, { VERCEL: "1", PAIRFI_PREVIEW_LOCK_TRADING: "false" }, { PAIRFI_PREVIEW_LOCK_TRADING: "true" }]) {
      for (const flag of [undefined, false, true]) assert.equal(tradingPathLocked(flag, hostedEnv), true, `hosted ${JSON.stringify(hostedEnv)} + config ${String(flag)} stays locked`);
      assert.equal(hostedWriteBlocked(["approve", "launchSecondaryPair"], hostedEnv), true, "secondary pair write batch refused");
      const stamped = await stampHostedConfigResponse(new Response(JSON.stringify({ previewLockTrading: false }), { headers: { "content-type": "application/json" } }), hostedEnv);
      assert.equal(((await stamped.json()) as { previewLockTrading: boolean }).previewLockTrading, true, "hosted /api/config forces previewLockTrading");
    }
    assert.equal(tradingPathLocked(true, {}), true, "explicit config lock locks off-host");
    assert.equal(tradingPathLocked(false, {}), false, "off-host local proofs stay open only on explicit false");
    for (const file of ["lib/agents/live/review/service.ts", "lib/agents/live/review/http.ts", "lib/agents/live/review/next-route.ts", "lib/agents/live/review/route-core.ts", "lib/agents/live/review/facts.ts", "components/agents/live/review/proposal-detail.tsx", "components/agents/live/review/review-queue.tsx"]) {
      assert.doesNotMatch(source(file), /writeContract|sendTransaction|privateKey|signTypedData|eth_sign/, file);
    }
  }],

  ["A24", "Missing allowance: review completes without a signature; each allowance and the factory call is separate", async () => {
    const h = createHarness();
    h.permit();
    h.creatorFacts.set(CREATOR, { baseBalance: "1000", quoteBalance: "1000", nativeGas: "1", allowances: [], simulation: "ALLOWANCE_REQUIRED" });
    const { proposalId } = await submitManual(h);
    const approved = await approveNow(h, proposalId);
    assert.equal(approved.decision, "APPROVED", "human review completes without a premature approval signature");
    const handoff = await openHandoff(h.deps, h.creator(), proposalId, handoffArgs());
    assert.equal(handoff.kind, "READY");
    assert.equal((handoff as { allowanceRequired: boolean }).allowanceRequired, true);
    const plan = handoff.plan!;
    assert.deepEqual(plan.map((s) => s.id), ["allowance-base", "allowance-fee", "factory"]);
    assert.deepEqual(plan.map((s) => s.amountRaw), ["20", "5", null], "bounded, exact allowances");
    assert.ok(plan.every((s) => s.spender === null || s.spender === FACTORY));
    const allowances: { token: string; spender: string; amount: string }[] = [];
    const { driver, calls } = walletDriver(h, {
      afterConfirm: (step) => {
        if (step.kind === "ALLOWANCE") allowances.push({ token: step.token!, spender: FACTORY, amount: step.amountRaw! });
        h.creatorFacts.set(CREATOR, { ...h.creatorFacts.get(CREATOR), allowances: [...allowances], simulation: allowances.length >= 2 ? "pass" : "ALLOWANCE_REQUIRED" });
      },
    });
    const run = await executeCreatorSteps(h.deps, h.creator(), proposalId, 1, driver);
    assert.equal(run.outcome, "FACTORY_SUBMITTED");
    const confirms = calls.filter((c) => c.kind === "confirm").map((c) => c.step);
    assert.deepEqual(confirms, ["allowance-base", "allowance-fee", "factory"], "every step is a separate confirmation");
    const order = calls.map((c) => c.kind);
    for (let i = 0; i < order.length; i += 1) if (order[i] === "confirm") assert.equal(order[i - 1], "simulate", "each write simulated first");
    const h2 = createHarness();
    h2.permit();
    h2.creatorFacts.set(CREATOR, { baseBalance: "1000", quoteBalance: "1000", nativeGas: "1", allowances: [], simulation: "ALLOWANCE_REQUIRED" });
    const p2 = await submitManual(h2);
    await approveNow(h2, p2.proposalId);
    const second = walletDriver(h2, { afterConfirm: () => h2.advance(REVISION_TTL_MS) });
    const stopped = await executeCreatorSteps(h2.deps, h2.creator(), p2.proposalId, 1, second.driver);
    assert.equal(stopped.outcome, "STOPPED");
    assert.equal(second.calls.filter((c) => c.kind === "confirm").length, 1, "expiry between steps stops later prompts");
  }],

  ["A25", "Dismissed prompt or wallet change does not reject the proposal or fake execution", async () => {
    const h = createHarness();
    const proposalId = await approvedFunded(h);
    const dismissed = walletDriver(h, { confirm: () => ({ kind: "rejected" }) });
    const r1 = await executeCreatorSteps(h.deps, h.creator(), proposalId, 1, dismissed.driver);
    assert.equal(r1.outcome, "CANCELLED");
    assert.equal(r1.attempt?.outcome, "CANCELLED");
    const d = await detailAs(h, h.reviewer(), proposalId, 1);
    assert.equal(d.decision, "APPROVED", "wallet rejection is not proposal rejection");
    assert.notEqual(d.lifecycle, "CREATED");
    const changed = walletDriver(h, { confirm: () => ({ kind: "account-changed" }) });
    const r2 = await executeCreatorSteps(h.deps, h.creator(), proposalId, 1, changed.driver);
    assert.equal(r2.outcome, "CANCELLED");
    assert.match(r2.message, /Checks must run again/);
    const switched = walletDriver(h, { account: () => ({ address: CREATOR_2, chainId: 46630 }) });
    const r3 = await executeCreatorSteps(h.deps, h.creator(), proposalId, 1, switched.driver);
    assert.equal(r3.outcome, "STOPPED");
    assert.equal(switched.calls.filter((c) => c.kind === "confirm").length, 0, "no prompt for a different account");
    const net = walletDriver(h, { account: () => ({ address: CREATOR, chainId: 1 }) });
    const r4 = await executeCreatorSteps(h.deps, h.creator(), proposalId, 1, net.driver);
    assert.equal(r4.outcome, "STOPPED");
    assert.equal(net.calls.filter((c) => c.kind === "confirm").length, 0);
  }],

  ["A26", "Broadcast before expiry, receipt after; indexing failure keeps confirmed; no resubmission", async () => {
    const h = createHarness();
    const proposalId = await approvedFunded(h);
    const pending = walletDriver(h, { receipt: () => "pending" });
    const r = await executeCreatorSteps(h.deps, h.creator(), proposalId, 1, pending.driver);
    assert.equal(r.outcome, "PENDING");
    const attempt = r.attempt!;
    const hash = attempt.steps[0].txHash!;
    h.advance(REVISION_TTL_MS);
    const rec = await reconcileExecution(h.deps, attempt.id, { txHash: hash, chainId: 46630, to: FACTORY, from: CREATOR, status: "success", canonical: true, pairCreated: { factory: FACTORY, baseToken: BASE, quoteAsset: QUOTE, creator: CREATOR, pairId: "12" }, indexing: "failed" });
    assert.equal(rec.outcome, "CONFIRMED_INDEXING");
    assert.equal(rec.detail, "Transaction confirmed; market data updating.");
    assert.equal(rec.pairHref, "/pairs/12");
    const stored = h.store.snapshot().attempts[attempt.id];
    assert.ok(stored.steps.some((s) => s.txHash === hash), "submitted hash preserved");
    const again = walletDriver(h);
    const retry = await executeCreatorSteps(h.deps, h.creator(), proposalId, 1, again.driver);
    assert.equal(again.calls.filter((c) => c.kind === "confirm").length, 0, "refresh/retry cannot cause another submission");
    assert.notEqual(retry.outcome, "FACTORY_SUBMITTED");
  }],

  ["A27", "Independently existing pair and pasted hashes never claim creation from the proposal", async () => {
    const h = createHarness();
    const { proposalId: rejected } = await submitManual(h);
    await rejectNow(h, rejected);
    const obs = await observeExistingPair(h.deps, rejected, 1, "33");
    assert.equal(obs.label, "Pair already exists");
    const r = await detailAs(h, h.reviewer(), rejected, 1);
    assert.equal(r.decision, "REJECTED");
    assert.equal(r.lifecycle, "REJECTED", "review history preserved");
    await observeExistingPair(h.deps, rejected, 1, "33");
    assert.equal(h.store.snapshot().events.filter((e) => e.action === "INDEPENDENT_PAIR_OBSERVED").length, 1, "deduplicated observation");
    const { proposalId: expired } = await submitManual(h, OWNER_A, { action: action({ baseToken: BASE_2 }) });
    h.advance(REVISION_TTL_MS);
    await observeExistingPair(h.deps, expired, 1, "34");
    assert.equal((await detailAs(h, h.reviewer(), expired, 1)).state, "EXPIRED");
    const h2 = createHarness();
    const open = await approvedFunded(h2);
    const pending = walletDriver(h2, { receipt: () => "pending" });
    const run = await executeCreatorSteps(h2.deps, h2.creator(), open, 1, pending.driver);
    const pasted = await reconcileExecution(h2.deps, run.attempt!.id, { txHash: "0x" + "ee".repeat(32), chainId: 46630, to: FACTORY, from: CREATOR, status: "success", canonical: true, pairCreated: { factory: FACTORY, baseToken: BASE, quoteAsset: QUOTE, creator: CREATOR, pairId: "35" }, indexing: "ok" });
    assert.equal(pasted.outcome, "UNVERIFIED");
    assert.equal(h2.store.snapshot().attempts[run.attempt!.id].outcome, "PENDING", "unrelated hash does not overwrite the recorded attempt");
    const unexec = await observeExistingPair(h2.deps, open, 1, "35");
    assert.equal(unexec.label, "Pair already exists");
    assert.equal((await detailAs(h2, h2.reviewer(), open, 1)).decision, "APPROVED");
    const all = [...Object.values(h.store.snapshot().outbox), ...Object.values(h2.store.snapshot().outbox)];
    assert.ok(!all.some((o) => o.message.includes("Created from this proposal")));
  }],

  ["A28", "Factory event attribution: confirmed, replacement, revert and reorg are truthful and durable", async () => {
    const setup = async () => {
      const h = createHarness();
      const id = await approvedFunded(h);
      const run = await executeCreatorSteps(h.deps, h.creator(), id, 1, walletDriver(h, { receipt: () => "pending" }).driver);
      return { h, id, attemptId: run.attempt!.id, hash: run.attempt!.steps[0].txHash! };
    };
    const ok = await setup();
    const event = { factory: FACTORY, baseToken: BASE, quoteAsset: QUOTE, creator: CREATOR, pairId: "40" };
    const confirmed = await reconcileExecution(ok.h.deps, ok.attemptId, { txHash: ok.hash, chainId: 46630, to: FACTORY, from: CREATOR, status: "success", canonical: true, pairCreated: event, indexing: "ok" });
    assert.equal(confirmed.outcome, "CONFIRMED");
    assert.equal((await detailAs(ok.h, ok.h.reviewer(), ok.id, 1)).lifecycle, "CREATED");
    assert.ok(Object.values(ok.h.store.snapshot().outbox).some((o) => o.message === "Created from this proposal: /pairs/40"));
    const reorg = await reconcileExecution(ok.h.deps, ok.attemptId, { txHash: ok.hash, chainId: 46630, to: FACTORY, from: CREATOR, status: "success", canonical: false, pairCreated: event, indexing: "ok" });
    assert.equal(reorg.outcome, "REORGED");
    const after = ok.h.store.snapshot().attempts[ok.attemptId];
    assert.deepEqual(after.history.map((x) => x.outcome).slice(-2), ["CONFIRMED", "REORGED"], "old observation preserved");
    assert.equal((await detailAs(ok.h, ok.h.reviewer(), ok.id, 1)).lifecycle, "AWAITING_CREATOR");
    const rv = await setup();
    assert.equal((await reconcileExecution(rv.h.deps, rv.attemptId, { txHash: rv.hash, chainId: 46630, to: FACTORY, from: CREATOR, status: "reverted", canonical: true, pairCreated: null, indexing: "ok" })).outcome, "FAILED");
    const rp = await setup();
    assert.equal((await reconcileExecution(rp.h.deps, rp.attemptId, { txHash: "0x" + "12".repeat(32), chainId: 46630, to: FACTORY, from: CREATOR, status: "success", canonical: true, pairCreated: event, indexing: "ok" })).outcome, "UNVERIFIED", "replacement hash is not attributed");
    const wrong = await setup();
    assert.equal((await reconcileExecution(wrong.h.deps, wrong.attemptId, { txHash: wrong.hash, chainId: 46630, to: FACTORY, from: CREATOR, status: "success", canonical: true, pairCreated: { ...event, creator: CREATOR_2 }, indexing: "ok" })).outcome, "UNVERIFIED", "creator mismatch");
    const pend = await setup();
    assert.equal((await reconcileExecution(pend.h.deps, pend.attemptId, { txHash: pend.hash, chainId: 46630, to: FACTORY, from: CREATOR, status: "pending", canonical: true, pairCreated: null, indexing: "pending" })).outcome, "PENDING");
  }],

  ["A29", "Unsupported external/routed/non-native/cross-chain opportunities are research only", async () => {
    const h = createHarness();
    const external = await submitManual(h, OWNER_A, { action: action({ kind: "EXTERNAL_POOL", method: null, external: { chainId: 1, venueId: "uniswap-v3", poolId: "0xpool", assetSide: "base", window: "24h" } }) });
    const routed = await submitManual(h, OWNER_A, { action: action({ kind: "ROUTED", method: null }) });
    const cross = await submitManual(h, OWNER_A, { action: action({ chainId: 8453 }) });
    for (const id of [external.proposalId, routed.proposalId, cross.proposalId]) {
      const d = await detailAs(h, h.reviewer(), id, 1);
      assert.equal(d.capability, "UNSUPPORTED_CREATION_GATEWAY");
      assert.equal(d.capabilityLabel, UNSUPPORTED_LABEL);
      assert.equal(d.links.handoff, null);
      assert.equal(d.allowedActions.approve.allowed, false);
      assert.equal(d.allowedActions.openAction.allowed, false);
      await expectReviewError(approveProposal(h.deps, h.reviewer(), id, { revision: 1, expectedVersion: d.stateVersion, evidenceDigest: d.evidenceDigest, validationId: "none", idempotencyKey: `u-${id}` }), 422, "UNSUPPORTED_CREATION_GATEWAY");
      const ho = await openHandoff(h.deps, h.creator(), id, { revision: 1, chainId: d.action.chainId, baseToken: d.action.baseToken, quoteAsset: d.action.quoteAsset, wallet: CREATOR });
      assert.equal(ho.canSign, false);
      assert.equal(ho.plan, null);
    }
    const ext = await detailAs(h, h.reviewer(), external.proposalId, 1);
    assert.equal(ext.researchLinks?.discovery, "/markets?chainId=1&venue=uniswap-v3&pool=0xpool", "exact external evidence link");
    assert.equal(ext.researchLinks?.dyor, null, "unavailable research destination is labeled, not invented");
    const queue = await listReviewQueue(h.deps, h.reviewer(), { view: "unsupported" });
    assert.equal(queue.rows.length, 3);
    assert.equal((await listReviewQueue(h.deps, h.reviewer(), {})).rows.length, 0, "not actionable review work");
    const nonNative = createHarness();
    nonNative.market.overrides = { pairFiNative: false };
    const nn = await submitManual(nonNative);
    const nnd = await detailAs(nonNative, nonNative.reviewer(), nn.proposalId, 1);
    await expectReviewError(approveProposal(nonNative.deps, nonNative.reviewer(), nn.proposalId, { revision: 1, expectedVersion: nnd.stateVersion, evidenceDigest: nnd.evidenceDigest, validationId: nnd.latestValidation!.id, idempotencyKey: "nn" }), 422);
    const closed = await rejectProposal(h.deps, h.reviewer(), external.proposalId, { revision: 1, expectedVersion: ext.stateVersion, idempotencyKey: "close", reasonCode: "UNSUPPORTED_CREATION_GATEWAY", reason: "No PairFi gateway for external pools." }) as { decision: string };
    assert.equal(closed.decision, "REJECTED");
    assert.ok((await detailAs(h, h.owner(OWNER_A), external.proposalId, 1)).evidence.rationale.length > 0, "evidence remains accessible");
  }],

  ["A30", "Legacy approve/reject routes: proposal id, decode once, same service, no bypass", async () => {
    const h = createHarness();
    h.publicSuggestions.set("s-9", null);
    const { proposalId } = await submitProposal(h.deps, h.anonymous(), manualInput({ sourceType: "PUBLIC_SCOUT", suggestionId: "s-9" }));
    assert.equal(proposalId, "suggestion:s-9");
    assert.deepEqual(reviewOperation("POST", "/api/agents/suggestions/suggestion%3As-9/approve"), { operation: "legacy-approve", proposalId: "suggestion:s-9" });
    assert.deepEqual(reviewOperation("POST", "/api/agents/suggestions/suggestion%253As-9/reject"), { operation: "legacy-reject", proposalId: "suggestion%3As-9" }, "decoded exactly once");
    const url = (id: string, op: string) => new URL(`http://x/api/agents/suggestions/${id}/${op}`);
    const missing = await handleReviewRequest("POST", url("suggestion%3As-9", "approve"), {}, h.reviewer(), h.deps);
    assert.equal(missing?.status, 428);
    const missingReject = await handleReviewRequest("POST", url("suggestion%3As-9", "reject"), { reason: "Old client" }, h.reviewer(), h.deps);
    assert.equal(missingReject?.status, 428);
    const unauth = await handleReviewRequest("POST", url("suggestion%3As-9", "approve"), {}, h.anonymous(), h.deps);
    assert.equal(unauth?.status, 401);
    await revalidateProposal(h.deps, h.reviewer(), proposalId, { revision: 1 });
    const d = await detailAs(h, h.reviewer(), proposalId, 1);
    const env = { revision: 1, expectedVersion: d.stateVersion, evidenceDigest: d.evidenceDigest, validationId: d.latestValidation!.id, idempotencyKey: "legacy" };
    const wrongType = await handleReviewRequest("POST", url("s-9", "approve"), env, h.reviewer(), h.deps);
    assert.equal(wrongType?.status, 404, "a suggestion id is never guessed as a proposal id");
    const doubleEncoded = await handleReviewRequest("POST", url("suggestion%253As-9", "approve"), env, h.reviewer(), h.deps);
    assert.equal(doubleEncoded?.status, 404);
    const ok = await handleReviewRequest("POST", url("suggestion%3As-9", "approve"), env, h.reviewer(), h.deps);
    assert.equal(ok?.status, 200);
    assert.equal((ok?.body as { decision: string }).decision, "APPROVED");
    const replay = await handleReviewRequest("POST", new URL(`http://x/api/agents/proposals/${encodeURIComponent(proposalId)}/approve`), env, h.reviewer(), h.deps);
    assert.equal((replay?.body as { eventId: string }).eventId, (ok?.body as { eventId: string }).eventId, "shared idempotency/CAS service");
    for (const file of ["app/api/agents/suggestions/[id]/approve/route.ts", "app/api/agents/suggestions/[id]/reject/route.ts"]) {
      const s = source(file);
      assert.match(s, /adminRoute\(\["SUPER_ADMIN", "ASSET_MANAGER"\]/);
      assert.match(s, /legacyProxyOptions/);
      assert.doesNotMatch(s, /reviewProposal|x-pairfi-admin-wallet/);
    }
    const server = source("scripts/agents/server.ts");
    assert.match(server, /REVIEWER_CONTEXT_REQUIRED/);
    assert.doesNotMatch(server, /reviewProposal\(/, "legacy bypass removed from the service");
    const live = source("lib/agents/live/service.ts");
    assert.match(live, /export async function reviewProposal[\s\S]{0,400}428/, "retired legacy decision function refuses");
  }],

  ["A31", "AUTO_APPROVE is never a human review", async () => {
    const h = createHarness();
    const { proposalId } = await submitManual(h, OWNER_A, { approvalPolicy: "AUTO_APPROVE" });
    const d = await detailAs(h, h.reviewer(), proposalId, 1);
    assert.equal(d.decision, "PENDING");
    assert.equal(d.approvalPolicy, "HUMAN_REVIEW");
    assert.equal(d.decisionRecord, null, "no reviewer claimed");
    assert.match(d.migrationNotice ?? "", /Auto-approval is not a human review/);
    const row = (await listReviewQueue(h.deps, h.reviewer(), {})).rows.find((r) => r.proposalId === proposalId);
    assert.equal(row?.legacyAutoApproval, true);
    const legacy = await importLegacyProposal(h.deps, { id: "legacy-auto", suggestionId: "s-old", status: "AWAITING_CREATOR", approvalPolicy: "AUTO_APPROVE", approvedBy: null, baseToken: BASE, baseSymbol: "PAIR", quoteAsset: QUOTE, quoteSymbol: "USDG", category: "other", createdAt: T0, expiresAt: new Date(T0.getTime() + REVISION_TTL_MS) });
    assert.equal(legacy.decision, "PENDING");
    assert.equal(legacy.reviewerWallet, null);
    assert.equal(legacy.decidedAt, null);
    assert.equal(legacy.legacy?.autoApproved, true);
    assert.equal(legacy.submittedAt, null, "requires a fresh owner submission before review");
    h.permit();
    h.fundCreator();
    const ho = await openHandoff(h.deps, h.creator(), proposalId, handoffArgs());
    assert.equal(ho.canSign, false, "never upgraded to signing");
    void REVIEWER;
  }],
];
