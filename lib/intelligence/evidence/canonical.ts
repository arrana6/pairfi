import type { EvidenceRecord, Finding, IntelligenceReport } from "./types";

const HASH = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
type FetchLike = typeof fetch;

function hexQuantity(value: unknown): number | null {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]+$/.test(value)) return null;
  const parsed = Number(BigInt(value));
  return Number.isSafeInteger(parsed) ? parsed : null;
}

async function rpc(url: string, method: string, params: unknown[], fetchImpl: FetchLike): Promise<unknown> {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(4_000),
  });
  if (!response.ok) throw new Error(`RPC HTTP ${response.status}`);
  const body = (await response.json()) as { result?: unknown; error?: { message?: string } };
  if (body.error) throw new Error(body.error.message || "RPC error");
  return body.result;
}

export interface CanonicalSwapProof {
  blockNumber: number;
  blockHash: string;
  transactionHash: string;
  logIndex: number;
  from: string | null;
  verifiedBy: "rpc-receipt";
}

/** The receipt and the block header must agree. A caller-supplied hash is only a comparison value. */
export async function verifySwapOnCanonicalChain(input: {
  rpcUrl: string;
  blockNumber: number;
  transactionHash: string;
  logIndex: number;
  claimedBlockHash?: string | null;
  fetchImpl?: FetchLike;
  headerCache?: Map<number, string>;
}): Promise<CanonicalSwapProof> {
  const fetchImpl = input.fetchImpl ?? fetch;
  if (!HASH.test(input.transactionHash) || !Number.isSafeInteger(input.blockNumber) || !Number.isSafeInteger(input.logIndex)) {
    throw new Error("Invalid swap on-chain proof");
  }
  const receipt = (await rpc(input.rpcUrl, "eth_getTransactionReceipt", [input.transactionHash], fetchImpl)) as {
    blockNumber?: unknown;
    blockHash?: unknown;
    from?: unknown;
    logs?: Array<{ logIndex?: unknown }>;
  } | null;
  const blockNumber = hexQuantity(receipt?.blockNumber);
  const receiptHash = typeof receipt?.blockHash === "string" ? receipt.blockHash : "";
  const logPresent = receipt?.logs?.some((log) => hexQuantity(log.logIndex) === input.logIndex) ?? false;
  if (!receipt || blockNumber !== input.blockNumber || !HASH.test(receiptHash) || !logPresent) {
    throw new Error("Transaction receipt does not match the indexed swap");
  }
  const cached = input.headerCache?.get(blockNumber);
  let headerHash = cached ?? "";
  if (!HASH.test(headerHash)) {
    const header = (await rpc(input.rpcUrl, "eth_getBlockByNumber", [`0x${blockNumber.toString(16)}`, false], fetchImpl)) as { hash?: unknown } | null;
    headerHash = typeof header?.hash === "string" ? header.hash : "";
    if (HASH.test(headerHash)) input.headerCache?.set(blockNumber, headerHash);
  }
  if (!HASH.test(headerHash) || headerHash.toLowerCase() !== receiptHash.toLowerCase()) {
    throw new Error("Canonical block hash changed; evidence invalidated");
  }
  if (input.claimedBlockHash && input.claimedBlockHash.toLowerCase() !== headerHash.toLowerCase()) {
    throw new Error("Canonical block hash changed; evidence invalidated");
  }
  const from = typeof receipt.from === "string" && ADDRESS.test(receipt.from) ? receipt.from.toLowerCase() : null;
  return { blockNumber, blockHash: headerHash, transactionHash: input.transactionHash, logIndex: input.logIndex, from, verifiedBy: "rpc-receipt" };
}

export function canonicalConflicts(records: EvidenceRecord[], canonicalHashByBlock: ReadonlyMap<number, string>): string[] {
  const conflicts: string[] = [];
  for (const record of records) {
    const block = record.source.blockNumber;
    const hash = record.source.blockHash;
    if (block === undefined || !hash) continue;
    const canonical = canonicalHashByBlock.get(block);
    if (canonical && canonical.toLowerCase() !== hash.toLowerCase()) conflicts.push(record.id);
  }
  return conflicts;
}

function withholdChanged(finding: Finding, conflicts: ReadonlySet<string>): Finding {
  if (finding.status !== "VERIFIED" || !finding.evidenceIds.some((id) => conflicts.has(id))) return finding;
  return {
    ...finding,
    status: "WITHHELD",
    classification: "unavailable",
    limitations: [...finding.limitations, "Canonical block hash changed; evidence invalidated."],
  };
}

/** A stored finding stays verified only while its block hash still matches the canonical header. */
export function invalidateReorganizedFindings(report: IntelligenceReport, conflictIds: string[]): IntelligenceReport {
  if (conflictIds.length === 0) return report;
  const conflicts = new Set(conflictIds);
  const sections = {
    priceAndVolume: report.sections.priceAndVolume.map((finding) => withholdChanged(finding, conflicts)),
    liquidity: report.sections.liquidity.map((finding) => withholdChanged(finding, conflicts)),
    wallets: report.sections.wallets.map((finding) => withholdChanged(finding, conflicts)),
    tokenRisk: report.sections.tokenRisk.map((finding) => withholdChanged(finding, conflicts)),
  };
  const verified = [...sections.priceAndVolume, ...sections.liquidity, ...sections.wallets, ...sections.tokenRisk].filter((finding) => finding.status === "VERIFIED");
  const status = report.status === "FAILED" ? "FAILED" : verified.length > 0 ? "COMPLETED" : "BLOCKED";
  return {
    ...report,
    status,
    sections,
    positiveObservations: verified.map((finding) => finding.statement),
    activity: {
      ...report.activity,
      findings: report.activity.findings.map((finding) => withholdChanged(finding, conflicts)),
      status: report.activity.findings.some((finding) => finding.status === "VERIFIED" && !finding.evidenceIds.some((id) => conflicts.has(id))) ? report.activity.status : "BLOCKED",
    },
    contradictions: [...report.contradictions, { description: "Canonical block hash changed; evidence invalidated.", evidenceIds: conflictIds }],
    limitations: [...report.limitations, "One or more stored block hashes no longer match the canonical chain."],
    confidence: verified.length === 0 ? "none" : "limited",
    summary: verified.length === 0 ? "Stored findings were withheld because canonical block hashes changed." : report.summary,
    stages: [...report.stages, { name: "canonical-recheck", status: "blocked", detail: "Canonical block hash changed; evidence invalidated." }],
  };
}
