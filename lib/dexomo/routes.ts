import { generateSiweNonce, parseSiweMessage } from "viem/siwe";
import { createPublicClient, http, type Hex } from "viem";
import type { NextRequest } from "next/server";
import { json } from "@/lib/api/serialize";
import { activeChain } from "@/lib/chain/config";
import { localDemoSessionAllowed } from "@/lib/dexomo/flags";
import { getTradingStore } from "@/lib/dexomo/get-store";
import { actorOrResponse, clientMeta, engineContext, engineResponse, setTradingCookie } from "@/lib/dexomo/http";
import { loadPairEvidence } from "@/lib/dexomo/load-evidence";
import { classifyPool } from "@/lib/dexomo/eligibility";
import {
  approveProposal,
  createAuthorization,
  pauseAuthorization,
  prepareProposal,
  readDesk,
  recordConsent,
  rejectProposal,
  resumeAuthorization,
  simulateCycle,
  stopAuthorization,
} from "@/lib/dexomo/engine";
import { LEGAL_BUNDLE_VERSION, LEGAL_DOCUMENTS, REQUIRED_ACKNOWLEDGEMENTS } from "@/lib/dexomo/legal";
import { AUTH_GAPS, LOCAL_DEMO_WALLET, TRADING_SIWE_STATEMENT } from "@/lib/dexomo/public";
import { publicTradingFlags } from "@/lib/dexomo/flags";
import { STRATEGIES } from "@/lib/dexomo/strategies";
import { issueTradingSession, readTradingActor, TRADING_COOKIE, TradingSessionConfigError } from "@/lib/dexomo/session";
import type { TradeSide } from "@/lib/dexomo/records";

export const dynamic = "force-dynamic";

const reader = createPublicClient({ chain: activeChain, transport: http(activeChain.rpcUrls.default.http[0]) });

export async function bootstrap() {
  try {
    const actor = await readTradingActor();
    const store = await getTradingStore();
    const desk = actor ? await readDesk(store, actor.wallet) : null;
    return json({
      ok: true,
      flags: publicTradingFlags(),
      strategies: STRATEGIES,
      documents: LEGAL_DOCUMENTS,
      acknowledgements: REQUIRED_ACKNOWLEDGEMENTS,
      bundleVersion: LEGAL_BUNDLE_VERSION,
      gaps: AUTH_GAPS,
      siweStatement: TRADING_SIWE_STATEMENT,
      localDemoSessionAvailable: localDemoSessionAllowed(),
      session: actor,
      desk,
    });
  } catch (error) {
    if (error instanceof TradingSessionConfigError) return json({ ok: false, code: "SESSION_NOT_CONFIGURED", message: error.message }, { status: 503 });
    throw error;
  }
}

export async function issueNonce() {
  const nonce = generateSiweNonce();
  const store = await getTradingStore();
  await store.saveNonce({ nonce, wallet: null, expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() });
  return json({ nonce });
}

export async function verifySiwe(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { message?: string; signature?: Hex } | null;
  if (!body?.message || !body.signature) return json({ ok: false, code: "VALIDATION", message: "message and signature are required" }, { status: 400 });
  const parsed = parseSiweMessage(body.message);
  if (!parsed.address || !parsed.nonce) return json({ ok: false, code: "VALIDATION", message: "Malformed SIWE message" }, { status: 400 });
  if (parsed.statement !== TRADING_SIWE_STATEMENT) return json({ ok: false, code: "VALIDATION", message: "Wrong SIWE statement for a paper-trading session" }, { status: 400 });
  if (parsed.chainId !== activeChain.id) return json({ ok: false, code: "VALIDATION", message: "Wrong chain in SIWE message" }, { status: 400 });
  const host = req.headers.get("host") ?? "";
  if (parsed.domain && host && parsed.domain !== host) return json({ ok: false, code: "VALIDATION", message: "SIWE domain mismatch" }, { status: 400 });
  const valid = await reader.verifySiweMessage({ message: body.message, signature: body.signature, nonce: parsed.nonce });
  if (!valid) return json({ ok: false, code: "UNAUTHENTICATED", message: "Invalid signature" }, { status: 401 });
  const store = await getTradingStore();
  const consumed = await store.consumeNonce(parsed.nonce, parsed.address.toLowerCase(), new Date());
  if (!consumed) return json({ ok: false, code: "UNAUTHENTICATED", message: "Invalid or expired nonce" }, { status: 401 });
  try {
    const { token, expiresAt, session } = await issueTradingSession(parsed.address, await clientMeta());
    return setTradingCookie(json({ ok: true, wallet: session.wallet, demo: false }), token, expiresAt);
  } catch (error) {
    if (error instanceof TradingSessionConfigError) return json({ ok: false, code: "SESSION_NOT_CONFIGURED", message: error.message }, { status: 503 });
    throw error;
  }
}

export async function logout() {
  const response = json({ ok: true });
  response.cookies.set(TRADING_COOKIE, "", { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 0 });
  return response;
}

export async function devSession() {
  if (!localDemoSessionAllowed()) {
    return json({ ok: false, code: "FORBIDDEN", message: "Local demo sessions are disabled. Connect a wallet and sign the paper-trading SIWE message." }, { status: 403 });
  }
  try {
    const { token, expiresAt, session } = await issueTradingSession(LOCAL_DEMO_WALLET, await clientMeta());
    return setTradingCookie(
      json({
        ok: true,
        wallet: session.wallet,
        demo: true,
        message: "Local demo session. This was not a wallet signature and cannot authorize live trading.",
      }),
      token,
      expiresAt,
    );
  } catch (error) {
    if (error instanceof TradingSessionConfigError) return json({ ok: false, code: "SESSION_NOT_CONFIGURED", message: error.message }, { status: 503 });
    throw error;
  }
}

export async function postConsent(req: NextRequest) {
  const gate = await actorOrResponse();
  if (!gate.actor) return gate.response;
  const body = (await req.json().catch(() => null)) as { documents?: { id: string; version: string }[]; acknowledgements?: Record<string, boolean> } | null;
  const store = await getTradingStore();
  return engineResponse(
    await recordConsent(store, engineContext(), {
      actorWallet: gate.actor.wallet,
      sessionId: gate.actor.sessionId,
      documents: body?.documents ?? [],
      acknowledgements: body?.acknowledgements ?? {},
      now: new Date(),
    }),
  );
}

export async function postAuthorization(req: NextRequest) {
  const gate = await actorOrResponse();
  if (!gate.actor) return gate.response;
  const body = (await req.json().catch(() => null)) as {
    strategyId?: string;
    strategyVersion?: number;
    allocatedUsd?: string;
    policy?: unknown;
    approvedPairIds?: string[];
  } | null;
  const store = await getTradingStore();
  return engineResponse(
    await createAuthorization(store, engineContext(), {
      actorWallet: gate.actor.wallet,
      strategyId: body?.strategyId ?? "",
      strategyVersion: body?.strategyVersion ?? 0,
      allocatedUsd: body?.allocatedUsd ?? "",
      policy: body?.policy ?? {},
      approvedPairIds: body?.approvedPairIds ?? [],
      now: new Date(),
    }),
  );
}

export async function postAuthorizationAction(id: string, action: "pause" | "resume" | "stop") {
  const gate = await actorOrResponse();
  if (!gate.actor) return gate.response;
  const store = await getTradingStore();
  const ctx = engineContext();
  const input = { actorWallet: gate.actor.wallet, authorizationId: id, now: new Date() };
  const result = action === "pause" ? await pauseAuthorization(store, ctx, input) : action === "resume" ? await resumeAuthorization(store, ctx, input) : await stopAuthorization(store, ctx, input);
  return engineResponse(result);
}

export async function postIntent(req: NextRequest) {
  const gate = await actorOrResponse();
  if (!gate.actor) return gate.response;
  const body = (await req.json().catch(() => null)) as {
    authorizationId?: string;
    pairId?: string;
    side?: TradeSide;
    notionalUsd?: string;
    quantityRaw?: string;
    fullPosition?: boolean;
    idempotencyKey?: string;
    execution?: "paper" | "live";
  } | null;
  if (!body?.authorizationId || !body.pairId || (body.side !== "BUY" && body.side !== "SELL") || !body.idempotencyKey) {
    return json({ ok: false, code: "VALIDATION", message: "authorizationId, pairId, side, and idempotencyKey are required" }, { status: 400 });
  }
  const evidence = await loadPairEvidence(body.pairId);
  const store = await getTradingStore();
  return engineResponse(
    await simulateCycle(store, engineContext(), {
      actorWallet: gate.actor.wallet,
      authorizationId: body.authorizationId,
      pairId: body.pairId,
      side: body.side,
      notionalUsd: body.notionalUsd,
      quantityRaw: body.quantityRaw,
      fullPosition: body.fullPosition,
      idempotencyKey: body.idempotencyKey,
      execution: body.execution === "live" ? "live" : "paper",
      evidence,
      now: new Date(),
    }),
  );
}

export async function getEligibility(pairId: string | null) {
  if (!pairId) return json({ ok: false, code: "VALIDATION", message: "pairId is required" }, { status: 400 });
  const evidence = await loadPairEvidence(pairId);
  const result = classifyPool(evidence, new Date());
  return json({
    ok: true,
    evidence: { ...evidence, note: "Observation timestamps and base decimals stay empty when the current market payload does not carry them." },
    eligibility: {
      ...result,
      price1e18: result.price1e18?.toString() ?? null,
      liquidityUsdMicro: result.liquidityUsdMicro?.toString() ?? null,
    },
  });
}

export async function postProposal(req: NextRequest) {
  const gate = await actorOrResponse();
  if (!gate.actor) return gate.response;
  const body = (await req.json().catch(() => null)) as {
    authorizationId?: string;
    pairId?: string;
    side?: TradeSide;
    notionalUsd?: string;
    quantityRaw?: string;
    fullPosition?: boolean;
  } | null;
  if (!body?.authorizationId || !body.pairId || (body.side !== "BUY" && body.side !== "SELL")) {
    return json({ ok: false, code: "VALIDATION", message: "authorizationId, pairId, and side are required" }, { status: 400 });
  }
  const evidence = await loadPairEvidence(body.pairId);
  const store = await getTradingStore();
  return engineResponse(
    await prepareProposal(store, engineContext(), {
      actorWallet: gate.actor.wallet,
      authorizationId: body.authorizationId,
      pairId: body.pairId,
      side: body.side,
      notionalUsd: body.notionalUsd,
      quantityRaw: body.quantityRaw,
      fullPosition: body.fullPosition,
      evidence,
      now: new Date(),
    }),
  );
}

export async function postProposalDecision(id: string, action: "approve" | "reject") {
  const gate = await actorOrResponse();
  if (!gate.actor) return gate.response;
  const store = await getTradingStore();
  const ctx = engineContext();
  if (action === "reject") return engineResponse(await rejectProposal(store, ctx, { actorWallet: gate.actor.wallet, proposalId: id, now: new Date() }));
  const existing = await store.getProposal(id);
  const evidence = await loadPairEvidence(existing?.pairId ?? "0x0000000000000000000000000000000000000000");
  return engineResponse(await approveProposal(store, ctx, { actorWallet: gate.actor.wallet, proposalId: id, evidence, now: new Date() }));
}
