import { parseReportRequest, ReportError } from "@/lib/intel/report-contract";
import { dyorFormat, parseLegacyDyorRequest } from "@/lib/intel/legacy-dyor-contract";
import { buildHostedDyorReport } from "@/lib/agents/live/dyor/report";
import { agentRequestIdentity } from "@/lib/agents/live/identity-context";
import { isAuthenticatedOwnerId } from "@/lib/auth/privy-session";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";
import { agentsDatabaseName } from "@/lib/agents/db";
import { handleAgentApplication } from "./application";
import { buildAgentsDyorReport } from "@/lib/agents/live/dyor/native-report";
import { agentsPreviewHost, AgentFlowError, getPairBuilder, getSuggestion, listSuggestions, reviewSuggestion, startPairBuilder } from "@/lib/agents/live/service";
import { verifyReviewerContext, type ReviewerContext } from "@/lib/agents/live/review/authority";
import { handleReviewRequest, REVIEWER_OPERATIONS, reviewOperation } from "@/lib/agents/live/review/http";
import { ReviewError } from "@/lib/agents/live/review/types";
import { normalizeAgentAddress } from "@/lib/agents/live/types";
import { isAllowedAgentsHost } from "@/lib/agents/live/allowed-hosts";
import { createReportCache, reportCacheOptionsFromEnv, type ReportCache } from "@/lib/intel/report-cache";

const HOST = "127.0.0.1";
// Exact-host allowlist (lib/agents/live/allowed-hosts.ts) replaces the former team-scoped regex.

let dyorCache: { signature: string; cache: ReportCache } | null = null;
/** Process-local DYOR cache/limiter, rebuilt only when its env configuration changes. */
function dyorReports(env: Record<string, string | undefined>): ReportCache {
  const options = reportCacheOptionsFromEnv(env);
  const signature = `${options.ttlMs}:${options.maxInflight}`;
  if (!dyorCache || dyorCache.signature !== signature) dyorCache = { signature, cache: createReportCache(options) };
  return dyorCache.cache;
}

export function agentsHealthBody(env: Record<string, string | undefined> = process.env) {
  return { ok: true, service: "pairfi-agents", database: agentsDatabaseName(env) };
}

export async function handleAgentsRequest(req: IncomingMessage, body: Buffer | undefined, env: Record<string, string | undefined> = process.env): Promise<{ status: number; body: unknown }> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (req.method === "GET" && url.pathname === "/health") {
    try {
      return { status: 200, body: agentsHealthBody(env) };
    } catch {
      return { status: 503, body: { ok: false, service: "pairfi-agents" } };
    }
  }
  if (!authorized(req.headers.authorization, env.PAIRFI_AGENTS_API_TOKEN ?? "")) return { status: 401, body: { error: "unauthorized" } };
  if (req.headers.origin) return { status: 403, body: { error: "browser_access_denied" } };
  const host = header(req, "x-pairfi-preview-host");
  const localTest = env.PAIRFI_AGENTS_LOCAL_TEST === "1" && /^127\.0\.0\.1:\d+$/.test(host);
  if (!isAllowedAgentsHost(host, env) && !localTest) return { status: 403, body: { error: "preview_host_required" } };
  try {
    const review = await dispatchReview(req, url, body, env);
    if (review) return review;
    return await agentRequestIdentity.run(isAuthenticatedOwnerId(header(req, "x-pairfi-agent-owner")) ? header(req, "x-pairfi-agent-owner") : null, () => agentsPreviewHost.run(host, () => dispatch(req.method ?? "GET", url, body, header(req, "x-pairfi-agent-owner"), env)));
  } catch (err) {
    if (err instanceof ReportError) return { status: err.status, body: { error: err.message, code: err.code } };
    if (err instanceof AgentFlowError) return { status: err.status, body: { error: err.message } };
    return { status: 503, body: { error: "agents_unavailable", code: "AGENTS_UNAVAILABLE" } };
  }
}

/**
 * Agents review journey. Reviewer authority comes only from the signed, request-bound context that the
 * Next server attaches after a live session and on-chain role check; x-pairfi-admin-wallet is ignored.
 */
async function dispatchReview(req: IncomingMessage, url: URL, body: Buffer | undefined, env: Record<string, string | undefined>): Promise<{ status: number; body: unknown } | null> {
  const method = req.method ?? "GET";
  const op = (() => {
    try { return reviewOperation(method, url.pathname); } catch { return undefined; }
  })();
  if (op === null) return null;
  if (op === undefined) return { status: 400, body: { error: "Invalid proposal id.", code: "INVALID_INPUT" } };
  const requestId = header(req, "x-pairfi-request-id");
  const rawContext = header(req, "x-pairfi-reviewer-context");
  let reviewer: ReviewerContext | null = null;
  if (rawContext) {
    try {
      reviewer = verifyReviewerContext(rawContext, { proposalId: op.proposalId, operation: op.operation, requestId }, env.PAIRFI_AGENTS_API_TOKEN ?? "", new Date());
    } catch (err) {
      if (err instanceof ReviewError) return { status: err.status, body: { error: err.message, code: err.code } };
      throw err;
    }
  } else if (REVIEWER_OPERATIONS.has(op.operation)) {
    return { status: 403, body: { error: "admin_required", code: "REVIEWER_CONTEXT_REQUIRED" } };
  }
  const ownerHeader = header(req, "x-pairfi-agent-owner");
  let payload: unknown = undefined;
  if (method !== "GET") {
    try { payload = body?.length ? JSON.parse(body.toString("utf8")) : {}; } catch { return { status: 400, body: { error: "Invalid JSON.", code: "INVALID_INPUT" } }; }
  }
  return handleReviewRequest(method, url, payload, {
    requestId: requestId || "service",
    ownerId: isAuthenticatedOwnerId(ownerHeader) ? ownerHeader : null,
    reviewer,
    verifiedWallets: [],
  });
}

async function dispatch(method: string, url: URL, body: Buffer | undefined, ownerId: string, env: Record<string, string | undefined>): Promise<{ status: number; body: unknown }> {
  const suggestion = url.pathname.match(/^\/api\/agents\/suggestions\/([^/]+)$/);
  const suggestionAction = url.pathname.match(/^\/api\/agents\/suggestions\/([^/]+)\/(review)$/);
  const proposal = url.pathname.match(/^\/api\/agents\/pair-builder\/([^/]+)$/);
  const dyor = url.pathname.match(/^\/api\/intel\/dyor\/([^/]+)\/([^/]+)$/);
  if (method === "GET" && url.pathname === "/api/agents/suggestions") {
    const creator = normalizeAgentAddress(url.searchParams.get("creator"));
    if (url.searchParams.get("creator") && !creator) return { status: 400, body: { error: "Invalid creator address." } };
    return { status: 200, body: await listSuggestions({ creator }) };
  }
  if (method === "GET" && suggestion) {
    const row = await getSuggestion(decodeURIComponent(suggestion[1]));
    return row ? { status: 200, body: row } : { status: 404, body: { error: "Suggestion not found." } };
  }
  if (method === "POST" && suggestionAction?.[2] === "review") {
    return { status: 200, body: await reviewSuggestion(decodeURIComponent(suggestionAction[1]), caller(body)) };
  }
  if (method === "POST" && url.pathname === "/api/agents/pair-builder") {
    const payload = jsonBody(body);
    return { status: 200, body: await startPairBuilder({
      baseToken: text(payload.baseToken),
      quoteAsset: text(payload.quoteAsset),
      caller: typeof payload.caller === "string" ? normalizeAgentAddress(payload.caller) : null,
      suggestionId: typeof payload.suggestionId === "string" ? payload.suggestionId : null,
    }) };
  }
  if (method === "GET" && proposal) {
    const row = await getPairBuilder(decodeURIComponent(proposal[1]), normalizeAgentAddress(url.searchParams.get("caller")));
    return row ? { status: 200, body: row } : { status: 404, body: { error: "Proposal not found." } };
  }
  if (method === "GET" && dyor) {
    const chainId = Number(dyor[1]);
    const token = normalizeAgentAddress(decodeURIComponent(dyor[2]));
    if (!Number.isInteger(chainId) || chainId <= 0 || !token) return { status: 400, body: { error: "Invalid DYOR subject.", invented: false } };
    if (dyorFormat(url.searchParams) === "ask-v1") {
      const request = parseReportRequest(dyor[1], token, url.searchParams);
      const previewHost = agentsPreviewHost.getStore() ?? "";
      // Public, anonymous report: cache key never includes owner, wallet, question or host.
      return { status: 200, body: await dyorReports(env).load(request, () => buildHostedDyorReport(request, previewHost)) };
    }
    const request = parseLegacyDyorRequest(dyor[1], token, url.searchParams);
    return { status: 200, body: await dyorReports(env).limit(() => buildAgentsDyorReport({ chainId, token, request })) };
  }
  const application = await handleAgentApplication(method, url, body, ownerId);
  if (application) return application;
  return { status: 404, body: { error: "not_found" } };
}

function authorized(headerValue: string | undefined, token: string) {
  if (token.length < 32) return false;
  const got = Buffer.from(headerValue ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

function header(req: IncomingMessage, name: string) {
  const value = req.headers[name];
  return typeof value === "string" ? value : "";
}

function jsonBody(body: Buffer | undefined): Record<string, unknown> {
  if (!body?.length) return {};
  const parsed = JSON.parse(body.toString("utf8")) as unknown;
  return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
}

function caller(body: Buffer | undefined) {
  const payload = jsonBody(body);
  return typeof payload.caller === "string" ? normalizeAgentAddress(payload.caller) : null;
}

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

export function startAgentsServer(env: Record<string, string | undefined> = process.env) {
  if ((env.HOST ?? HOST) !== HOST) throw new Error("Agents API must bind to 127.0.0.1");
  const port = Number(env.PORT ?? 4192);
  const server = createServer({ maxHeaderSize: 16384 }, async (req, res) => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 512_000) return send(res, 413, { error: "request_too_large" });
      chunks.push(Buffer.from(chunk));
    }
    const result = await handleAgentsRequest(req, Buffer.concat(chunks), env);
    send(res, result.status, result.body);
  });
  server.listen(port, HOST);
  return server;
}

function send(res: ServerResponse, status: number, body: unknown) {
  if (res.writableEnded) return;
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(body));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startAgentsServer();
}
