import { error, json } from "@/lib/api/serialize";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { publicStorageError } from "@/lib/intelligence/evidence/database";
import { investigationStore, readInvestigation } from "@/lib/intelligence/evidence/service";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return error("Sign in required.", 401);
  try {
    const { id } = await params;
    const record = await readInvestigation(ownerId, id, await investigationStore());
    if (!record) return error("Investigation not found", 404);
    return json({ investigationId: record.id, evidence: record.report.evidence });
  } catch (cause) {
    return error(publicStorageError(cause), 503);
  }
}
