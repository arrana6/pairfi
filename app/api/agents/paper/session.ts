import { NextResponse } from "next/server";
import { ensureAgentOwnerId } from "@/lib/agents/definitions/owner";
import { approveCopilotProposal, createAuthorization, prepareCopilotProposal, recordConsent, setRunStatus, simulateAutopilot, type EngineCtx, type PaperStore } from "@/lib/agents/paper/engine";
import { MemoryPaperStore } from "@/lib/agents/paper/memory-store";
import type { PoolEvidence } from "@/lib/agents/paper/eligibility";

const globalStore = globalThis as unknown as { dexomoPaper?: MemoryPaperStore };
function store(): PaperStore {
  return (globalStore.dexomoPaper ??= new MemoryPaperStore());
}
function ctx(): EngineCtx {
  return { newId: () => crypto.randomUUID() };
}

export async function paperOwner(): Promise<{ ownerId: string } | { response: NextResponse }> {
  try {
    return { ownerId: await ensureAgentOwnerId() };
  } catch {
    return { response: NextResponse.json({ ok: false, code: "UNAUTHENTICATED", message: "Sign in with Privy. A checkbox is not an owner record." }, { status: 401 }) };
  }
}

export async function postConsent(body: { acknowledgements?: Record<string, boolean> }) {
  const gate = await paperOwner();
  if ("response" in gate) return gate.response;
  const result = await recordConsent(store(), ctx(), { ownerId: gate.ownerId, acknowledgements: body.acknowledgements ?? {}, now: new Date() });
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}

export async function postAuthorization(body: { slug?: string; allocatedUsd?: string; policy?: unknown; approvedPoolIds?: string[]; approvedTokenAddresses?: string[] }) {
  const gate = await paperOwner();
  if ("response" in gate) return gate.response;
  const result = await createAuthorization(store(), ctx(), {
    ownerId: gate.ownerId,
    slug: body.slug ?? "",
    allocatedUsd: body.allocatedUsd ?? "",
    policy: body.policy ?? {},
    approvedPoolIds: body.approvedPoolIds ?? [],
    approvedTokenAddresses: body.approvedTokenAddresses ?? [],
    now: new Date(),
  });
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}

export async function postCopilotProposal(body: { authorizationId?: string; poolId?: string; tokenAddress?: string; notionalUsd?: string; evidence?: PoolEvidence }) {
  const gate = await paperOwner();
  if ("response" in gate) return gate.response;
  if (!body.authorizationId || !body.poolId || !body.tokenAddress || !body.notionalUsd || !body.evidence) {
    return NextResponse.json({ ok: false, code: "VALIDATION", message: "Proposal fields are required." }, { status: 400 });
  }
  const result = await prepareCopilotProposal(store(), ctx(), { ownerId: gate.ownerId, authorizationId: body.authorizationId, poolId: body.poolId, tokenAddress: body.tokenAddress, notionalUsd: body.notionalUsd, evidence: body.evidence, now: new Date() });
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}

export async function postCopilotDecision(id: string, action: "approve" | "reject", evidence?: PoolEvidence) {
  const gate = await paperOwner();
  if ("response" in gate) return gate.response;
  if (action === "reject") {
    const proposal = await store().getProposal(id);
    if (!proposal || proposal.ownerId !== gate.ownerId) return NextResponse.json({ ok: false, code: "FORBIDDEN", message: "Proposal is not yours." }, { status: 403 });
    await store().saveProposal({ ...proposal, status: "REJECTED" });
    return NextResponse.json({ ok: true });
  }
  if (!evidence) return NextResponse.json({ ok: false, code: "VALIDATION", message: "Evidence is required." }, { status: 400 });
  const result = await approveCopilotProposal(store(), ctx(), { ownerId: gate.ownerId, proposalId: id, evidence, now: new Date() });
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}

export async function postAutopilotIntent(body: { authorizationId?: string; poolId?: string; tokenAddress?: string; notionalUsd?: string; idempotencyKey?: string; execution?: "paper" | "live"; evidence?: PoolEvidence }) {
  const gate = await paperOwner();
  if ("response" in gate) return gate.response;
  if (!body.authorizationId || !body.poolId || !body.tokenAddress || !body.notionalUsd || !body.idempotencyKey || !body.evidence) {
    return NextResponse.json({ ok: false, code: "VALIDATION", message: "Intent fields are required." }, { status: 400 });
  }
  const result = await simulateAutopilot(store(), ctx(), {
    ownerId: gate.ownerId,
    authorizationId: body.authorizationId,
    poolId: body.poolId,
    tokenAddress: body.tokenAddress,
    notionalUsd: body.notionalUsd,
    idempotencyKey: body.idempotencyKey,
    execution: body.execution === "live" ? "live" : "paper",
    evidence: body.evidence,
    now: new Date(),
  });
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}

export async function postRunStatus(id: string, action: "pause" | "resume" | "stop") {
  const gate = await paperOwner();
  if ("response" in gate) return gate.response;
  const result = await setRunStatus(store(), { ownerId: gate.ownerId, authorizationId: id, action, now: new Date() });
  return NextResponse.json(result, { status: result.ok ? 200 : 422 });
}
