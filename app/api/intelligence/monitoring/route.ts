import { error, json } from "@/lib/api/serialize";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { publicStorageError } from "@/lib/intelligence/evidence/database";
import { createMonitoringRule, investigationStore, parseInvestigationRequest } from "@/lib/intelligence/evidence/service";

export const dynamic = "force-dynamic";

export async function GET() {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return error("Sign in required.", 401);
  try {
    return json({ ownerId, rules: await (await investigationStore()).listRules(ownerId) });
  } catch (cause) {
    return error(publicStorageError(cause), 503);
  }
}

export async function POST(req: Request) {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return error("Sign in required.", 401);
  const text = await req.text();
  if (text.length > 4_096) return error("Request is too large", 413);
  let body: { kind?: unknown; thresholdBps?: unknown; chainId?: unknown; venueId?: unknown; poolId?: unknown };
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    return error("Invalid monitoring rule");
  }
  const parsed = parseInvestigationRequest({ chainId: body.chainId, venueId: body.venueId, poolId: body.poolId });
  if ("error" in parsed) return error(parsed.error);
  if (body.kind !== "indexer-not-healthy" && body.kind !== "quote-volume-change-bps") return error("Unsupported monitoring rule");
  if (body.thresholdBps !== undefined && (typeof body.thresholdBps !== "number" || !Number.isSafeInteger(body.thresholdBps) || body.thresholdBps < 0)) {
    return error("Invalid monitoring threshold");
  }
  try {
    const result = await createMonitoringRule({
      ownerId,
      market: parsed.market,
      kind: body.kind,
      thresholdBps: typeof body.thresholdBps === "number" ? body.thresholdBps : null,
      nowMs: Date.now(),
      store: await investigationStore(),
    });
    if (!result.rule) return error(result.error ?? "Invalid monitoring rule", result.httpStatus);
    return json({ ...result.rule, executionAllowed: false });
  } catch (cause) {
    return error(publicStorageError(cause), 503);
  }
}
