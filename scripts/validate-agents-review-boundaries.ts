/**
 * Agents human review authorization boundaries (independent review remediation).
 * - CSRF: browser mutations require an exact, well-formed Origin equal to the request URL origin.
 * - Creator readiness is bound to the authenticated principal's verified creator wallet.
 * - Next route boundary: a non-admin Agent owner can read detail and revalidate their own proposal,
 *   while reviewer-only operations still require reviewer authority.
 * Deterministic local fixtures only. Any network call fails the run.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reviewerAuthFailure, reviewerFromAdmin, type ReviewerContext } from "../lib/agents/live/review/authority";
import { createReviewRoute, isTrustedSameOrigin, type ReviewRouteDeps } from "../lib/agents/live/review/route-core";
import { approveProposal, getProposalDetail, openHandoff, revalidateProposal, runPostDecisionWork, submitProposal } from "../lib/agents/live/review/service";
import { decodeAdminSessionCookieValue } from "../lib/admin/session-token";
import { BASE, CREATOR, CREATOR_2, createHarness, manualInput, OWNER_A, OWNER_B, QUOTE, REVIEWER } from "./agents-human-review/fixtures";

globalThis.fetch = async () => {
  throw new Error("remote contact attempted");
};

type Harness = ReturnType<typeof createHarness>;
const APP = "https://app.pairfi.test";
const checks: [string, () => Promise<void>][] = [];
const check = (name: string, fn: () => Promise<void>) => checks.push([name, fn]);

function post(path: string, headers: Record<string, string>, body: unknown = {}) {
  return new Request(`${APP}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
}

async function approved(h: Harness) {
  h.permit();
  h.fundCreator();
  const { proposalId } = await submitProposal(h.deps, h.owner(OWNER_A), manualInput());
  const p = h.reviewer();
  await revalidateProposal(h.deps, p, proposalId, { revision: 1 });
  const d = await getProposalDetail(h.deps, p, proposalId, 1);
  if (d.requiresRevision || !d.latestValidation) throw new Error("detail with validation expected");
  await approveProposal(h.deps, p, proposalId, { revision: 1, expectedVersion: d.stateVersion, evidenceDigest: d.evidenceDigest, validationId: d.latestValidation.id, idempotencyKey: `approve-${proposalId}` });
  return proposalId;
}

type Revalidated = { validation: { purpose: string; creatorReady: boolean; creator: unknown[]; evaluatedCaller: string | null }; readiness: string };
const handoffArgs = (wallet = CREATOR) => ({ revision: 1, chainId: 46630, baseToken: BASE, quoteAsset: QUOTE, seedAmountRaw: null, wallet });

/* ------------------------------------------------------------------ CSRF */

const csrfReq = (origin: string | null, url = `${APP}/api/agents/proposals/x/approve`) =>
  new Request(url, { method: "POST", headers: origin == null ? {} : { origin }, body: "{}" });

check("CSRF exact same origin passes", async () => {
  assert.equal(isTrustedSameOrigin(csrfReq(APP)), true);
  assert.equal(isTrustedSameOrigin(csrfReq("http://localhost:3000", "http://localhost:3000/api/agents/proposals")), true);
});
check("CSRF cross origin blocks", async () => {
  assert.equal(isTrustedSameOrigin(csrfReq("https://evil.example")), false);
  assert.equal(isTrustedSameOrigin(csrfReq("https://app.pairfi.test.evil.example")), false);
  assert.equal(isTrustedSameOrigin(csrfReq("https://sub.app.pairfi.test")), false);
});
check("CSRF same host, different scheme blocks", async () => {
  assert.equal(isTrustedSameOrigin(csrfReq("http://app.pairfi.test")), false);
  assert.equal(isTrustedSameOrigin(csrfReq("https://localhost:3000", "http://localhost:3000/api/agents/proposals")), false);
});
check("CSRF same host, different port blocks", async () => {
  assert.equal(isTrustedSameOrigin(csrfReq("https://app.pairfi.test:8443")), false);
});
check("CSRF missing Origin blocks (Sec-Fetch-Site is not a substitute)", async () => {
  assert.equal(isTrustedSameOrigin(csrfReq(null)), false);
  const sfs = new Request(`${APP}/api/agents/proposals/x/approve`, { method: "POST", headers: { "sec-fetch-site": "same-origin" }, body: "{}" });
  assert.equal(isTrustedSameOrigin(sfs), false);
  assert.equal(isTrustedSameOrigin(csrfReq("")), false);
});
check("CSRF malformed Origin blocks", async () => {
  for (const bad of ["null", "not a url", "app.pairfi.test", `${APP}/`, `${APP}/path`, `${APP}?q=1`, "https://user@app.pairfi.test", "javascript:alert(1)", "file:///etc/passwd", `${APP}, https://evil.example`]) {
    assert.equal(isTrustedSameOrigin(csrfReq(bad)), false, bad);
  }
});
check("CSRF enforced on every mutation route before any authority lookup", async () => {
  let lookups = 0;
  const route = createReviewRoute({
    resolveReviewer: async () => { lookups += 1; return null; },
    readOwnerId: async () => { lookups += 1; return OWNER_A; },
    agentsConfigured: () => false,
    proxy: async () => { throw new Error("proxy must not be reached"); },
    serviceToken: () => "",
    reviewDeps: createHarness().deps,
  });
  for (const path of ["/api/agents/proposals", "/api/agents/proposals/p1/revalidate", "/api/agents/proposals/p1/approve", "/api/agents/proposals/p1/reject", "/api/agents/proposals/p1/handoff", "/api/agents/suggestions/p1/approve", "/api/agents/suggestions/p1/reject"]) {
    for (const headers of [{} as Record<string, string>, { origin: "https://evil.example" }, { origin: "http://app.pairfi.test" }, { origin: "null" }]) {
      const res = await route(post(path, headers));
      assert.equal(res.status, 403, `${path} ${JSON.stringify(headers)}`);
      assert.equal((await res.json()).code, "CSRF");
    }
  }
  assert.equal(lookups, 0);
  const src = readFileSync("lib/agents/live/review/next-route.ts", "utf8");
  assert.ok(src.includes("createReviewRoute") && !/sec-fetch-site/i.test(src) && !/\.host\s*===/.test(src), "next-route delegates to the exact-origin core");
});

/* ---------------------------------------------------- creator verification */

check("Reviewer refresh cannot mark the creator verified", async () => {
  const h = createHarness();
  const id = await approved(h);
  h.creatorCalls.length = 0;
  const r = await revalidateProposal(h.deps, h.reviewer(), id, { revision: 1 }) as Revalidated;
  assert.equal(r.validation.creatorReady, false);
  assert.equal(r.validation.purpose, "REFRESH", "structural refresh");
  assert.equal(r.validation.creator.length, 0);
  assert.equal(r.validation.evaluatedCaller, null);
  assert.notEqual(r.readiness, "READY");
  assert.deepEqual(h.creatorCalls, [], "no creator facts read for a non-creator");
  // A reviewer who also happens to be the owner of another account still is not the creator.
  const r2 = await revalidateProposal(h.deps, h.reviewer(REVIEWER, { DEFAULT_ADMIN_ROLE: true }, OWNER_B), id, { revision: 1 }) as Revalidated;
  assert.equal(r2.validation.creatorReady, false);
});
check("Owner refresh cannot mark the creator verified", async () => {
  const h = createHarness();
  const id = await approved(h);
  const r = await revalidateProposal(h.deps, h.owner(OWNER_A), id, { revision: 1 }) as Revalidated;
  assert.equal(r.validation.creatorReady, false);
  assert.equal(r.validation.purpose, "REFRESH");
  assert.notEqual(r.readiness, "READY");
  const detail = await getProposalDetail(h.deps, h.owner(OWNER_A), id, 1);
  if (detail.requiresRevision) throw new Error("revision expected");
  assert.notEqual(detail.readiness, "READY");
});
check("Wrong verified wallet cannot mark the creator verified", async () => {
  const h = createHarness();
  const id = await approved(h);
  h.fundCreator(CREATOR_2);
  // Owner holding a verified wallet that is not the creator: owner visibility only.
  const r = await revalidateProposal(h.deps, h.creator([CREATOR_2], OWNER_A), id, { revision: 1 }) as Revalidated;
  assert.equal(r.validation.creatorReady, false);
  assert.equal(r.validation.purpose, "REFRESH");
  // Not the owner and not the creator: invisible.
  await assert.rejects(revalidateProposal(h.deps, h.creator([CREATOR_2]), id, { revision: 1 }), (e: { status?: number }) => e.status === 404);
  // Claimed-but-unverified wallet (no verifiedWallets) as owner.
  const r3 = await revalidateProposal(h.deps, h.creator([], OWNER_A), id, { revision: 1 }) as Revalidated;
  assert.equal(r3.validation.creatorReady, false);
});
check("Exact verified creator can perform CREATOR_READINESS", async () => {
  const h = createHarness();
  const id = await approved(h);
  const r = await revalidateProposal(h.deps, h.creator([CREATOR.toUpperCase().replace("0X", "0x")]), id, { revision: 1 }) as Revalidated;
  assert.equal(r.validation.purpose, "CREATOR_READINESS");
  assert.equal(r.validation.evaluatedCaller, CREATOR);
  assert.equal(r.validation.creatorReady, true);
  assert.equal(r.readiness, "READY");
});
check("Post-decision worker never records creatorReady", async () => {
  const h = createHarness();
  const id = await approved(h);
  await runPostDecisionWork(h.deps);
  const vals = Object.values(h.store.snapshot().validations).filter((v) => v.proposalId === id && v.purpose === "POST_DECISION");
  assert.ok(vals.length >= 1);
  assert.ok(vals.every((v) => v.creatorReady === false));
});
check("openHandoff stays fail closed", async () => {
  const h = createHarness();
  const id = await approved(h);
  for (const p of [h.reviewer(), h.owner(OWNER_A), h.creator([CREATOR_2], OWNER_A), h.creator([], OWNER_A)]) {
    const res = await openHandoff(h.deps, p, id, handoffArgs());
    assert.equal(res.canSign, false);
    assert.notEqual(res.kind, "READY");
  }
  const spoofed = await openHandoff(h.deps, h.creator([CREATOR]), id, handoffArgs(CREATOR_2));
  assert.equal(spoofed.canSign, false);
  h.lock();
  const locked = await openHandoff(h.deps, h.creator(), id, handoffArgs());
  assert.equal(locked.canSign, false, "hosted RC2 lock");
  assert.notEqual(locked.kind, "READY");
});

/* -------------------------------------------- Next route owner integration */

function ownerRoute(h: Harness, over: Partial<ReviewRouteDeps> = {}) {
  let proxied = 0;
  const route = createReviewRoute({
    resolveReviewer: async () => null,
    readOwnerId: async () => OWNER_A,
    agentsConfigured: () => false,
    proxy: async () => { proxied += 1; return new Response("{}", { status: 599 }); },
    serviceToken: () => "",
    reviewDeps: h.deps,
    ...over,
  });
  return { route, proxied: () => proxied };
}

check("getAdmin without an admin session is null, not a rejection", async () => {
  const decoded = await decodeAdminSessionCookieValue(undefined);
  assert.equal(decoded.ok, false);
  assert.equal((decoded as { code: string }).code, "NO_COOKIE");
  const auth = readFileSync("lib/admin/auth.ts", "utf8");
  assert.match(auth, /if \(!decoded\.ok\) return decoded;/, "no cookie returns before any DB/RPC access");
  assert.match(auth, /return result\.ok \? result\.admin : null;/, "getAdmin returns null instead of throwing");
  const nextRoute = readFileSync("lib/agents/live/review/next-route.ts", "utf8");
  assert.match(nextRoute, /return admin \? reviewerFromAdmin\(admin, new Date\(\)\) : null;/);
});
check("Non-admin owner: detail through the route boundary", async () => {
  const h = createHarness();
  const { route, proxied } = ownerRoute(h);
  const sub = await route(post("/api/agents/proposals", { origin: APP }, manualInput()));
  assert.equal(sub.status, 200, await sub.clone().text());
  const { proposalId } = await sub.json() as { proposalId: string };
  const res = await route(new Request(`${APP}/api/agents/proposals/${encodeURIComponent(proposalId)}?revision=1`));
  assert.equal(res.status, 200, await res.clone().text());
  const body = await res.json() as { proposalId: string; revision: number; decision: string };
  assert.equal(body.proposalId, proposalId);
  assert.equal(body.decision, "PENDING");
  // Stale/non-admin admin cookie or a role-read outage does not block the owner's own detail.
  for (const err of [reviewerAuthFailure(401, "INVALID_SESSION"), reviewerAuthFailure(403, "ADMIN_NOT_FOUND"), reviewerAuthFailure(503, "ROLE_LOOKUP_UNAVAILABLE")]) {
    const r = await ownerRoute(h, { resolveReviewer: async () => { throw err; } }).route(new Request(`${APP}/api/agents/proposals/${encodeURIComponent(proposalId)}?revision=1`));
    assert.equal(r.status, 200, `${err.status} ${await r.clone().text()}`);
  }
  // Another owner cannot read it.
  const other = await ownerRoute(h, { readOwnerId: async () => OWNER_B }).route(new Request(`${APP}/api/agents/proposals/${encodeURIComponent(proposalId)}?revision=1`));
  assert.equal(other.status, 404);
  assert.equal(proxied(), 0);
});
check("Non-admin owner: revalidate through the route boundary", async () => {
  const h = createHarness();
  const { route } = ownerRoute(h);
  const sub = await route(post("/api/agents/proposals", { origin: APP }, manualInput()));
  const { proposalId } = await sub.json() as { proposalId: string };
  const res = await route(post(`/api/agents/proposals/${encodeURIComponent(proposalId)}/revalidate`, { origin: APP }, { revision: 1 }));
  assert.equal(res.status, 200, await res.clone().text());
  const body = await res.json() as Revalidated;
  assert.equal(body.validation.purpose, "REFRESH");
  assert.equal(body.validation.creatorReady, false);
  const outage = await ownerRoute(h, { resolveReviewer: async () => { throw reviewerAuthFailure(503, undefined); } }).route(post(`/api/agents/proposals/${encodeURIComponent(proposalId)}/revalidate`, { origin: APP }, { revision: 1 }));
  assert.equal(outage.status, 200);
  const crossOwner = await ownerRoute(h, { readOwnerId: async () => OWNER_B }).route(post(`/api/agents/proposals/${encodeURIComponent(proposalId)}/revalidate`, { origin: APP }, { revision: 1 }));
  assert.equal(crossOwner.status, 404);
  const noOrigin = await route(post(`/api/agents/proposals/${encodeURIComponent(proposalId)}/revalidate`, {}, { revision: 1 }));
  assert.equal(noOrigin.status, 403);
});
check("Reviewer authorization not weakened at the route boundary", async () => {
  const h = createHarness();
  const { route } = ownerRoute(h);
  const sub = await route(post("/api/agents/proposals", { origin: APP }, manualInput()));
  const { proposalId } = await sub.json() as { proposalId: string };
  const id = encodeURIComponent(proposalId);
  // Owner without reviewer authority: reviewer-only operations require a reviewer session.
  assert.equal((await route(new Request(`${APP}/api/agents/review/proposals`))).status, 401);
  for (const op of ["approve", "reject"]) assert.equal((await route(post(`/api/agents/proposals/${id}/${op}`, { origin: APP }, { revision: 1 }))).status, 401, op);
  for (const op of ["approve", "reject"]) assert.equal((await route(post(`/api/agents/suggestions/${id}/${op}`, { origin: APP }, { revision: 1 }))).status, 401, op);
  // Reviewer-only operations keep failing closed on reviewer-auth failures even for an authenticated owner.
  const outage = ownerRoute(h, { resolveReviewer: async () => { throw reviewerAuthFailure(503, undefined); } }).route;
  assert.equal((await outage(new Request(`${APP}/api/agents/review/proposals`))).status, 503);
  assert.equal((await outage(post(`/api/agents/proposals/${id}/approve`, { origin: APP }, { revision: 1 }))).status, 503);
  // Anonymous callers keep the reviewer-auth failure on owner operations (no silent downgrade).
  const anon = ownerRoute(h, { readOwnerId: async () => null, resolveReviewer: async () => { throw reviewerAuthFailure(503, undefined); } }).route;
  assert.equal((await anon(new Request(`${APP}/api/agents/proposals/${id}?revision=1`))).status, 503);
  // A non-reviewer admin role does not become a reviewer.
  const weak: ReviewerContext = reviewerFromAdmin({ wallet: REVIEWER, sessionId: "s", onChainRoles: { RISK_MANAGER_ROLE: true } }, h.now());
  const weakRoute = ownerRoute(h, { readOwnerId: async () => null, resolveReviewer: async () => weak }).route;
  const q = await weakRoute(new Request(`${APP}/api/agents/review/proposals`));
  assert.equal(q.status, 403);
  // A real reviewer still decides through the same boundary.
  const reviewer = reviewerFromAdmin({ wallet: REVIEWER, sessionId: "s2", onChainRoles: { ASSET_MANAGER_ROLE: true } }, h.now());
  const rev = ownerRoute(h, { readOwnerId: async () => null, resolveReviewer: async () => reviewer }).route;
  assert.equal((await rev(post(`/api/agents/proposals/${id}/revalidate`, { origin: APP }, { revision: 1 }))).status, 200);
  const d = await (await rev(new Request(`${APP}/api/agents/proposals/${id}?revision=1`))).json() as { stateVersion: number; evidenceDigest: string; latestValidation: { id: string } };
  const ok = await rev(post(`/api/agents/proposals/${id}/approve`, { origin: APP }, { revision: 1, expectedVersion: d.stateVersion, evidenceDigest: d.evidenceDigest, validationId: d.latestValidation.id, idempotencyKey: "route-approve" }));
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.equal((await ok.json() as { decision: string }).decision, "APPROVED");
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
  console.log(`REVIEW BOUNDARY CHECKS: ${checks.length - failed}/${checks.length}`);
  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
