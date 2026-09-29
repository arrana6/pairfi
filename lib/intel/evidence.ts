import { SOURCE_NAME, type IntelSourceType } from "./constants";
import type { EvidenceRecord, IntelClaim } from "./types";

export class EvidenceBag {
  private items: EvidenceRecord[] = [];
  private seq = 0;

  add(
    input: Omit<EvidenceRecord, "id" | "sourceName"> & {
      id?: string;
      sourceName?: string;
    },
  ): EvidenceRecord {
    this.seq += 1;
    const record: EvidenceRecord = {
      id: input.id ?? `ev_${this.seq}`,
      sourceType: input.sourceType,
      sourceName: input.sourceName ?? SOURCE_NAME[input.sourceType],
      chainId: input.chainId,
      tokenAddress: input.tokenAddress,
      walletAddress: input.walletAddress,
      marketKey: input.marketKey,
      txHash: input.txHash,
      blockNumber: input.blockNumber,
      timestamp: input.timestamp,
      url: input.url ?? null,
      title: input.title,
      rawFact: input.rawFact,
      structuredFact: input.structuredFact,
    };
    this.items.push(record);
    return record;
  }

  indexFact(input: {
    sourceType: IntelSourceType;
    rawFact: string;
    structuredFact?: Record<string, unknown>;
    chainId?: number;
    tokenAddress?: string;
    walletAddress?: string;
    marketKey?: string;
    txHash?: string;
    blockNumber?: string;
    timestamp?: string;
    url?: string | null;
    title?: string;
  }): EvidenceRecord {
    return this.add({
      ...input,
      structuredFact: input.structuredFact ?? {},
    });
  }

  all(): EvidenceRecord[] {
    return this.items.slice();
  }

  byId(id: string): EvidenceRecord | undefined {
    return this.items.find((e) => e.id === id);
  }
}

export function linkClaim(text: string, evidenceIds: string[]): IntelClaim {
  const unique = [...new Set(evidenceIds.filter(Boolean))];
  if (unique.length === 0) {
    throw new Error("DYOR claims require at least one evidence id");
  }
  return { text, evidenceIds: unique };
}

export function isIntelClaim(value: unknown): value is IntelClaim {
  if (!value || typeof value !== "object") return false;
  const row = value as { text?: unknown; evidenceIds?: unknown };
  return typeof row.text === "string" && Array.isArray(row.evidenceIds);
}

export function collectClaims(value: unknown, out: IntelClaim[] = []): IntelClaim[] {
  if (value == null) return out;
  if (isIntelClaim(value)) {
    out.push(value);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectClaims(item, out);
    return out;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.claim === "string" && Array.isArray(record.evidenceIds)) {
      out.push({ text: record.claim, evidenceIds: record.evidenceIds as string[] });
    }
    for (const item of Object.values(record)) collectClaims(item, out);
  }
  return out;
}

export function claimsMissingEvidence(value: unknown): IntelClaim[] {
  return collectClaims(value).filter((c) => c.evidenceIds.length === 0);
}
