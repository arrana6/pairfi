import { error, json } from "@/lib/api/serialize";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { publicStorageError } from "@/lib/intelligence/evidence/database";
import { investigationStore, listInvestigations, parseInvestigationRequest, startInvestigation } from "@/lib/intelligence/evidence/service";
import { resolveIntelligenceSource } from "@/lib/intelligence/evidence/source";
import type { InvestigationStore } from "@/lib/intelligence/evidence/store";

export const dynamic = "force-dynamic";

async function requireStore(): Promise<InvestigationStore | string> {
  try {
    return await investigationStore();
  } catch (cause) {
    return publicStorageError(cause);
  }
}

export async function GET(req: Request) {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return error("Sign in required.", 401);
  const store = await requireStore();
  if (typeof store === "string") return error(store, 503);
  const limit = Number(new URL(req.url).searchParams.get("limit") ?? 20);
  try {
    const records = await listInvestigations(ownerId, Number.isFinite(limit) ? limit : 20, store);
    return json({ ownerId, investigations: records.map((record) => record.report) });
  } catch (cause) {
    return error(publicStorageError(cause), 503);
  }
}

export async function POST(req: Request) {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return error("Sign in required.", 401);
  const store = await requireStore();
  if (typeof store === "string") return error(store, 503);
  const text = await req.text();
  if (text.length > 4_096) return error("Request is too large", 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return error("Invalid investigation request");
  }
  const parsed = parseInvestigationRequest(body);
  if ("error" in parsed) return error(parsed.error);
  const idempotencyKey = req.headers.get("idempotency-key");
  if (idempotencyKey && idempotencyKey.length > 80) return error("Invalid idempotency key");
  const result = await startInvestigation({
    ownerId,
    market: parsed.market,
    windowMs: parsed.windowMs,
    nowMs: Date.now(),
    source: await resolveIntelligenceSource(),
    idempotencyKey,
    store,
  });
  if (!result.report) return error(result.error ?? "Investigation failed", result.httpStatus);
  return json(result.report);
}
