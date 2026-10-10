import { agentRequestIdentity } from "@/lib/agents/live/identity-context";
import { Prisma } from "@/lib/generated/prisma/client";
import { agentsDatabase } from "@/lib/agents/db";
import { startPairBuilder } from "@/lib/agents/live/service";
import { isAgentAddress, type AgentSuggestion } from "@/lib/agents/live/types";
import { assertReadOnlyStrategy, type StrategyPairProposal } from "@/lib/agents/strategy/types";

export type PairProposalGateway = {
  submit(input: { suggestion: AgentSuggestion; agentId: string; runId: string; now: Date }): Promise<StrategyPairProposal>;
};

/** Opens a proposal through Pair Builder. Eligibility, review, and creator signature stay on that path. */
export function createPairBuilderGateway(): PairProposalGateway {
  return {
    async submit(input) {
      assertReadOnlyStrategy();
      if (input.suggestion.suggestedAction !== "PROPOSE_PAIR") {
        throw new Error("Only PROPOSE_PAIR suggestions can open a pair proposal.");
      }
      if (!isAgentAddress(input.suggestion.baseToken) || !isAgentAddress(input.suggestion.quoteAsset)) {
        throw new Error("Pair proposals require token and quote addresses.");
      }
      if (input.suggestion.baseToken === input.suggestion.quoteAsset) {
        throw new Error("Pair proposals require two different assets.");
      }
      await persistSuggestion(input.suggestion);
      const owner = await agentsDatabase().agentDefinition.findUnique({ where: { id: input.agentId } });
      const view = await agentRequestIdentity.run(owner?.ownerId ?? null, () => startPairBuilder({
        baseToken: input.suggestion.baseToken,
        quoteAsset: input.suggestion.quoteAsset,
        caller: input.suggestion.creator,
        suggestionId: input.suggestion.id,
        now: input.now,
      }));
      if (view.executedTxHash || view.storedStatus === "CREATED" || view.prepared.autoSubmit || view.prepared.agentWallet !== null) {
        throw new Error("Strategy engine cannot submit or mark a pair created.");
      }
      if (view.approvalPolicy !== "HUMAN_REVIEW" && view.approvalPolicy !== "AUTO_APPROVE") {
        throw new Error("Pair proposal returned an unknown approval policy.");
      }
      return {
        id: view.id,
        suggestionId: input.suggestion.id,
        agentId: input.agentId,
        runId: input.runId,
        status: view.storedStatus,
        approvalPolicy: view.approvalPolicy,
        executedTxHash: null,
        creatorMustSign: true,
        autoSubmit: false,
        agentWallet: null,
        createdAt: input.now.toISOString(),
      };
    },
  };
}

async function persistSuggestion(suggestion: AgentSuggestion) {
  const db = agentsDatabase();
  const existing = await db.agentSuggestion.findUnique({ where: { id: suggestion.id } });
  if (existing) return;
  const data = {
    agentType: suggestion.agentType,
    baseToken: suggestion.baseToken,
    baseSymbol: suggestion.baseSymbol,
    quoteAsset: suggestion.quoteAsset,
    quoteSymbol: suggestion.quoteSymbol,
    category: suggestion.category,
    score: suggestion.score,
    confidence: suggestion.confidence,
    confidenceLabel: suggestion.confidenceLabel,
    rationale: suggestion.rationale as Prisma.InputJsonValue,
    signalData: suggestion.signalData as Prisma.InputJsonValue,
    eligibility: suggestion.eligibility,
    eligibilityReason: suggestion.eligibilityReason,
    creator: suggestion.creator,
    pairId: suggestion.pairId,
    expiresAt: new Date(suggestion.expiresAt),
    subjectKind: suggestion.subjectKind ?? "RELATIONSHIP",
    subjectRef: suggestion.subjectRef ?? suggestion.baseToken,
    suggestedAction: suggestion.suggestedAction ?? "OPPORTUNITY",
    definitionId: suggestion.definitionId ?? null,
    runId: suggestion.runId ?? null,
  };
  if (!existing) {
    await db.agentSuggestion.create({
      data: { ...data, id: suggestion.id, status: suggestion.status, createdAt: new Date(suggestion.createdAt) },
    });
    return;
  }

}
