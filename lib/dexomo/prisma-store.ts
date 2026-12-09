import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import type {
  ActivityRecord,
  AgentProposalRecord,
  ConsentRecord,
  PaperAccountRecord,
  PaperPositionRecord,
  RiskPolicy,
  SessionRecord,
  StrategyAuthorizationRecord,
  TradeIntentRecord,
} from "@/lib/dexomo/records";
import type { CommitResult, SimulationCommit, TradingStore } from "@/lib/dexomo/store";

function iso(value: Date): string {
  return value.toISOString();
}

function policyOf(value: Prisma.JsonValue): RiskPolicy {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Stored risk policy is unreadable");
  return value as RiskPolicy;
}

function documentsOf(value: Prisma.JsonValue): { id: string; version: string }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const id = "id" in item && typeof item.id === "string" ? item.id : "";
    const version = "version" in item && typeof item.version === "string" ? item.version : "";
    return id && version ? [{ id, version }] : [];
  });
}

function ackOf(value: Prisma.JsonValue): Record<string, boolean> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, boolean> = {};
  for (const [key, item] of Object.entries(value)) out[key] = item === true;
  return out;
}

function authOf(row: {
  id: string;
  wallet: string;
  strategyId: string;
  strategyVersion: number;
  experience: StrategyAuthorizationRecord["experience"];
  policyVersion: string;
  status: StrategyAuthorizationRecord["status"];
  policy: Prisma.JsonValue;
  allocatedUsdMicro: string;
  expiresAt: Date;
  consentRecordId: string;
  haltCode: string | null;
  protectiveExitIntentId: string | null;
  pausedAt: Date | null;
  stoppedAt: Date | null;
  createdAt: Date;
  version: number;
}): StrategyAuthorizationRecord {
  return {
    id: row.id,
    wallet: row.wallet,
    strategyId: row.strategyId,
    strategyVersion: row.strategyVersion,
    experience: row.experience,
    policyVersion: row.policyVersion,
    status: row.status,
    policy: policyOf(row.policy),
    allocatedUsdMicro: row.allocatedUsdMicro,
    expiresAt: iso(row.expiresAt),
    consentRecordId: row.consentRecordId,
    haltCode: row.haltCode,
    protectiveExitIntentId: row.protectiveExitIntentId,
    pausedAt: row.pausedAt ? iso(row.pausedAt) : null,
    stoppedAt: row.stoppedAt ? iso(row.stoppedAt) : null,
    createdAt: iso(row.createdAt),
    version: row.version,
  };
}

function accountOf(row: {
  id: string;
  wallet: string;
  authorizationId: string;
  cashUsdMicro: string;
  allocatedUsdMicro: string;
  highWaterUsdMicro: string;
  dayStartUsdMicro: string;
  dayStartDate: string;
  realizedPnlUsdMicro: string;
  lastEntryAt: Date | null;
  version: number;
  createdAt: Date;
}): PaperAccountRecord {
  return {
    id: row.id,
    wallet: row.wallet,
    authorizationId: row.authorizationId,
    cashUsdMicro: row.cashUsdMicro,
    allocatedUsdMicro: row.allocatedUsdMicro,
    highWaterUsdMicro: row.highWaterUsdMicro,
    dayStartUsdMicro: row.dayStartUsdMicro,
    dayStartDate: row.dayStartDate,
    realizedPnlUsdMicro: row.realizedPnlUsdMicro,
    lastEntryAt: row.lastEntryAt ? iso(row.lastEntryAt) : null,
    version: row.version,
    createdAt: iso(row.createdAt),
  };
}

function positionOf(row: PaperPositionRecord): PaperPositionRecord {
  return { ...row };
}

function intentOf(row: {
  id: string;
  wallet: string;
  idempotencyKey: string;
  authorizationId: string | null;
  experience: TradeIntentRecord["experience"];
  strategyId: string | null;
  strategyVersion: number | null;
  pairId: string;
  side: TradeIntentRecord["side"];
  status: TradeIntentRecord["status"];
  settlementKind: "PAPER_SIMULATION";
  executionRequested: string;
  notionalUsdMicro: string | null;
  quantityRaw: string | null;
  amountOutRaw: string | null;
  proceedsUsdMicro: string | null;
  rejectionCode: string | null;
  rejectionReason: string | null;
  eligibilityVersion: string | null;
  eligibilityVerdict: TradeIntentRecord["eligibilityVerdict"];
  eligibilityReasons: string[];
  simulatedFillRef: string | null;
  createdAt: Date;
}): TradeIntentRecord {
  return {
    ...row,
    executionRequested: row.executionRequested === "live" ? "live" : "paper",
    createdAt: iso(row.createdAt),
  };
}

function activityOf(row: { id: string; wallet: string; authorizationId: string | null; intentId: string | null; kind: string; message: string; createdAt: Date }): ActivityRecord {
  return { ...row, createdAt: iso(row.createdAt) };
}

function proposalOf(row: {
  id: string;
  wallet: string;
  authorizationId: string;
  pairId: string;
  side: AgentProposalRecord["side"];
  notionalUsdMicro: string | null;
  quantityRaw: string | null;
  fullPosition: boolean;
  rationale: string;
  eligibilityVerdict: AgentProposalRecord["eligibilityVerdict"];
  eligibilityReasons: string[];
  status: AgentProposalRecord["status"];
  expiresAt: Date;
  intentId: string | null;
  createdAt: Date;
}): AgentProposalRecord {
  return { ...row, expiresAt: iso(row.expiresAt), createdAt: iso(row.createdAt) };
}

function authData(next: StrategyAuthorizationRecord) {
  return {
    wallet: next.wallet,
    strategyId: next.strategyId,
    strategyVersion: next.strategyVersion,
    experience: next.experience,
    policyVersion: next.policyVersion,
    status: next.status,
    policy: next.policy as Prisma.InputJsonValue,
    allocatedUsdMicro: next.allocatedUsdMicro,
    expiresAt: new Date(next.expiresAt),
    consentRecordId: next.consentRecordId,
    haltCode: next.haltCode,
    protectiveExitIntentId: next.protectiveExitIntentId,
    pausedAt: next.pausedAt ? new Date(next.pausedAt) : null,
    stoppedAt: next.stoppedAt ? new Date(next.stoppedAt) : null,
    version: next.version,
  };
}

function accountData(next: PaperAccountRecord) {
  return {
    wallet: next.wallet,
    cashUsdMicro: next.cashUsdMicro,
    allocatedUsdMicro: next.allocatedUsdMicro,
    highWaterUsdMicro: next.highWaterUsdMicro,
    dayStartUsdMicro: next.dayStartUsdMicro,
    dayStartDate: next.dayStartDate,
    realizedPnlUsdMicro: next.realizedPnlUsdMicro,
    lastEntryAt: next.lastEntryAt ? new Date(next.lastEntryAt) : null,
    version: next.version,
  };
}

function isUnique(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export function createPrismaTradingStore(): TradingStore {
  return {
    async getConsent(wallet) {
      const row = await prisma.consentRecord.findFirst({ where: { wallet }, orderBy: { acceptedAt: "desc" } });
      if (!row) return null;
      const consent: ConsentRecord = {
        id: row.id,
        wallet: row.wallet,
        sessionId: row.sessionId,
        bundleVersion: row.bundleVersion,
        documents: documentsOf(row.documents),
        acknowledgements: ackOf(row.acknowledgements),
        acceptedAt: iso(row.acceptedAt),
      };
      return consent;
    },
    async saveConsent(record) {
      await prisma.consentRecord.create({
        data: {
          id: record.id,
          wallet: record.wallet,
          sessionId: record.sessionId,
          bundleVersion: record.bundleVersion,
          documents: record.documents as Prisma.InputJsonValue,
          acknowledgements: record.acknowledgements as Prisma.InputJsonValue,
          acceptedAt: new Date(record.acceptedAt),
        },
      });
    },
    async appendActivity(record) {
      await prisma.activityEvent.create({
        data: {
          id: record.id,
          wallet: record.wallet,
          authorizationId: record.authorizationId,
          intentId: record.intentId,
          kind: record.kind,
          message: record.message,
          createdAt: new Date(record.createdAt),
        },
      });
    },
    async getAuthorization(id) {
      const row = await prisma.strategyAuthorization.findUnique({ where: { id } });
      return row ? authOf(row) : null;
    },
    async listAuthorizations(wallet) {
      const rows = await prisma.strategyAuthorization.findMany({ where: { wallet }, orderBy: { createdAt: "desc" } });
      return rows.map(authOf);
    },
    async insertAuthorization(auth, account) {
      await prisma.strategyAuthorization.create({
        data: {
          id: auth.id,
          ...authData(auth),
          createdAt: new Date(auth.createdAt),
          paperAccount: {
            create: {
              id: account.id,
              ...accountData(account),
              createdAt: new Date(account.createdAt),
            },
          },
        },
      });
    },
    async replaceAuthorization(next) {
      const updated = await prisma.strategyAuthorization.updateMany({
        where: { id: next.id, version: next.version - 1 },
        data: authData(next),
      });
      if (updated.count === 1) return "ok";
      const current = await prisma.strategyAuthorization.findUnique({ where: { id: next.id } });
      return current ? "conflict" : "missing";
    },
    async getAccount(authorizationId) {
      const row = await prisma.paperAccount.findUnique({ where: { authorizationId } });
      return row ? accountOf(row) : null;
    },
    async listPositions(accountId) {
      const rows = await prisma.paperPosition.findMany({ where: { accountId } });
      return rows.map((row) => positionOf({
        id: row.id,
        accountId: row.accountId,
        pairId: row.pairId,
        quantityRaw: row.quantityRaw,
        costUsdMicro: row.costUsdMicro,
        markPrice1e18: row.markPrice1e18,
        baseDecimals: row.baseDecimals,
      }));
    },
    async findIntent(wallet, idempotencyKey) {
      const row = await prisma.tradeIntent.findUnique({ where: { wallet_idempotencyKey: { wallet, idempotencyKey } } });
      return row ? intentOf(row) : null;
    },
    async listIntents(wallet) {
      const rows = await prisma.tradeIntent.findMany({ where: { wallet }, orderBy: { createdAt: "desc" } });
      return rows.map(intentOf);
    },
    async listActivity(wallet) {
      const rows = await prisma.activityEvent.findMany({ where: { wallet }, orderBy: { createdAt: "desc" } });
      return rows.map(activityOf);
    },
    async getProposal(id) {
      const row = await prisma.agentProposal.findUnique({ where: { id } });
      return row ? proposalOf(row) : null;
    },
    async listProposals(wallet) {
      const rows = await prisma.agentProposal.findMany({ where: { wallet }, orderBy: { createdAt: "desc" } });
      return rows.map(proposalOf);
    },
    async insertProposal(record) {
      await prisma.agentProposal.create({ data: proposalData(record) });
    },
    async replaceProposal(record) {
      await prisma.agentProposal.update({ where: { id: record.id }, data: proposalData(record) });
    },
    async commitSimulation(input) {
      try {
        return await prisma.$transaction(async (tx) => commitInTransaction(tx, input));
      } catch (error) {
        if (!isUnique(error)) throw error;
        const existing = await prisma.tradeIntent.findUnique({
          where: { wallet_idempotencyKey: { wallet: input.intent.wallet, idempotencyKey: input.intent.idempotencyKey } },
        });
        if (!existing) return { applied: false, conflict: true };
        return { applied: false, conflict: false, intent: intentOf(existing) };
      }
    },
    async saveSession(record) {
      await prisma.tradingSession.create({
        data: {
          id: record.id,
          wallet: record.wallet,
          expiresAt: new Date(record.expiresAt),
          createdAt: new Date(record.createdAt),
          userAgent: record.userAgent,
          ip: record.ip,
        },
      });
    },
    async getSession(id) {
      const row = await prisma.tradingSession.findUnique({ where: { id } });
      if (!row) return null;
      const session: SessionRecord = {
        id: row.id,
        wallet: row.wallet,
        expiresAt: iso(row.expiresAt),
        createdAt: iso(row.createdAt),
        userAgent: row.userAgent,
        ip: row.ip,
      };
      return session;
    },
    async saveNonce(record) {
      await prisma.tradingNonce.create({ data: { nonce: record.nonce, wallet: record.wallet, expiresAt: new Date(record.expiresAt) } });
    },
    async consumeNonce(nonce, wallet, now) {
      const updated = await prisma.tradingNonce.updateMany({
        where: { nonce, wallet: null, expiresAt: { gt: now } },
        data: { wallet },
      });
      return updated.count === 1;
    },
  };
}

function proposalData(record: AgentProposalRecord) {
  return {
    id: record.id,
    wallet: record.wallet,
    authorizationId: record.authorizationId,
    pairId: record.pairId,
    side: record.side,
    notionalUsdMicro: record.notionalUsdMicro,
    quantityRaw: record.quantityRaw,
    fullPosition: record.fullPosition,
    rationale: record.rationale,
    eligibilityVerdict: record.eligibilityVerdict,
    eligibilityReasons: record.eligibilityReasons,
    status: record.status,
    expiresAt: new Date(record.expiresAt),
    intentId: record.intentId,
    createdAt: new Date(record.createdAt),
  };
}

type Tx = Prisma.TransactionClient;

async function commitInTransaction(tx: Tx, input: SimulationCommit): Promise<CommitResult> {
  const existing = await tx.tradeIntent.findUnique({
    where: { wallet_idempotencyKey: { wallet: input.intent.wallet, idempotencyKey: input.intent.idempotencyKey } },
  });
  if (existing) return { applied: false, conflict: false, intent: intentOf(existing) };
  if (input.account) {
    const current = await tx.paperAccount.findUnique({ where: { authorizationId: input.account.authorizationId } });
    if (!current || current.version !== input.account.version - 1) return { applied: false, conflict: true };
  }
  if (input.authorization) {
    const current = await tx.strategyAuthorization.findUnique({ where: { id: input.authorization.id } });
    if (!current || current.version !== input.authorization.version - 1) return { applied: false, conflict: true };
  }
  await tx.tradeIntent.create({ data: intentData(input.intent) });
  for (const extra of input.extraIntents) await tx.tradeIntent.create({ data: intentData(extra) });
  if (input.account) {
    await tx.paperAccount.update({ where: { authorizationId: input.account.authorizationId }, data: accountData(input.account) });
  }
  for (const position of input.positions) {
    await tx.paperPosition.upsert({
      where: { accountId_pairId: { accountId: position.accountId, pairId: position.pairId } },
      create: position,
      update: {
        quantityRaw: position.quantityRaw,
        costUsdMicro: position.costUsdMicro,
        markPrice1e18: position.markPrice1e18,
        baseDecimals: position.baseDecimals,
      },
    });
  }
  if (input.authorization) {
    await tx.strategyAuthorization.update({ where: { id: input.authorization.id }, data: authData(input.authorization) });
  }
  for (const event of input.activity) {
    await tx.activityEvent.create({
      data: {
        id: event.id,
        wallet: event.wallet,
        authorizationId: event.authorizationId,
        intentId: event.intentId,
        kind: event.kind,
        message: event.message,
        createdAt: new Date(event.createdAt),
      },
    });
  }
  if (input.proposal) await tx.agentProposal.update({ where: { id: input.proposal.id }, data: proposalData(input.proposal) });
  return { applied: true, intent: input.intent };
}

function intentData(intent: TradeIntentRecord) {
  return {
    id: intent.id,
    wallet: intent.wallet,
    idempotencyKey: intent.idempotencyKey,
    authorizationId: intent.authorizationId,
    experience: intent.experience,
    strategyId: intent.strategyId,
    strategyVersion: intent.strategyVersion,
    pairId: intent.pairId,
    side: intent.side,
    status: intent.status,
    settlementKind: intent.settlementKind,
    executionRequested: intent.executionRequested,
    notionalUsdMicro: intent.notionalUsdMicro,
    quantityRaw: intent.quantityRaw,
    amountOutRaw: intent.amountOutRaw,
    proceedsUsdMicro: intent.proceedsUsdMicro,
    rejectionCode: intent.rejectionCode,
    rejectionReason: intent.rejectionReason,
    eligibilityVersion: intent.eligibilityVersion,
    eligibilityVerdict: intent.eligibilityVerdict,
    eligibilityReasons: intent.eligibilityReasons,
    simulatedFillRef: intent.simulatedFillRef,
    createdAt: new Date(intent.createdAt),
  };
}
