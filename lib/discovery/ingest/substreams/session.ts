/**
 * Offline Substreams session: cursor, replay, undo, quota, and staging.
 *
 * The session writes normalized records into staging only. It never advances
 * a writer checkpoint and never writes canonical tables. Live streams stay
 * unauthorized.
 */
import { normalizeSubstreamsWindow, refuseUnauthorizedSubstreamsActivation } from "../adapters/graph-substreams";
import { adapterCanonicalWriteGuard } from "../consumer";
import { HistoricalCoverageLedger } from "../coverage";
import { IngestProviderHealthTracker } from "../health";
import {
  documentedFreeQuotaPolicies,
  ProviderQuotaLedger,
  sharedPinaxQuotaLedger,
  type PinaxSharedQuotaLedger,
} from "../quota";
import { MemoryIngestStaging, type StagingWriteResult } from "../staging";
import type { PgIngestStaging } from "../pg-staging";
import type { Client } from "pg";
import {
  DISCOVERY_INGEST_CHAIN_ID,
  DiscoveryIngestError,
  type IngestCheckpoint,
  type IngestProviderId,
  type NormalizedBlockRecord,
} from "../types";
import {
  assertEnvelope,
  emptyConsumption,
  pinaxUsdMicroForConsumption,
  type SubstreamsConsumption,
  type SubstreamsEnvelope,
} from "./billing";
import { assertCursorProvider, decodeSubstreamsCursor, encodeSubstreamsCursor, type SubstreamsCursor } from "./cursor";
import { extractFilteredBlock, type SubstreamsRawBlock } from "./extract";
import { SHARED_SUBSTREAMS_PACKAGE_ID } from "./package";
import { assertLiveTransportUnauthorized, describeGraphTransport, describePinaxTransport } from "./transport";

export type SubstreamsProvider = Extract<IngestProviderId, "graph-substreams" | "pinax-substreams">;

export type SubstreamsStagingSink = {
  write(record: NormalizedBlockRecord): StagingWriteResult | Promise<StagingWriteResult>;
  markOrphan(chainId: number, number: bigint, hash: string): void | Promise<void>;
  hashAt(
    chainId: number,
    number: bigint,
    source: SubstreamsProvider,
  ): string | null | Promise<string | null>;
  orphanAbove(
    chainId: number,
    lastValidNumber: bigint,
    source: SubstreamsProvider,
  ): NormalizedBlockRecord[] | Promise<NormalizedBlockRecord[]>;
};

export type SubstreamsBlockMessage = {
  kind: "block";
  cursor: string;
  processedBlocks: number;
  egressBytes: number;
  replay?: boolean;
  block: SubstreamsRawBlock;
};

export type SubstreamsUndoMessage = {
  kind: "undo";
  cursor: string;
  lastValidNumber: bigint | number | string;
  lastValidHash: string;
};

export type SubstreamsDisconnectMessage = {
  kind: "disconnect";
  reason: string;
};

export type SubstreamsStreamMessage = SubstreamsBlockMessage | SubstreamsUndoMessage | SubstreamsDisconnectMessage;

export type SubstreamsSessionStatus = "idle" | "open" | "disconnected" | "exhausted" | "failed";

type GraphQuota = {
  processed: ProviderQuotaLedger;
  egress: ProviderQuotaLedger;
};

let sharedGraphQuota: GraphQuota | null = null;

export function sharedGraphSubstreamsQuota(): GraphQuota {
  if (sharedGraphQuota) return sharedGraphQuota;
  const policies = documentedFreeQuotaPolicies().filter((policy) => policy.provider === "graph-substreams");
  const processed = policies.find((policy) => policy.unit === "processed-blocks");
  const egress = policies.find((policy) => policy.unit === "egress-bytes");
  if (!processed || !egress) {
    throw new DiscoveryIngestError("hard-limit-unestablished", "Graph Substreams quota policies are incomplete.");
  }
  sharedGraphQuota = {
    processed: new ProviderQuotaLedger("discovery", processed),
    egress: new ProviderQuotaLedger("discovery", egress),
  };
  return sharedGraphQuota;
}

export function resetGraphSubstreamsQuotaForTests(): void {
  sharedGraphQuota = null;
}

function parseMessage(raw: unknown): SubstreamsStreamMessage {
  if (!raw || typeof raw !== "object") {
    throw new DiscoveryIngestError("malformed", "Substreams message is malformed.");
  }
  const message = raw as Partial<SubstreamsStreamMessage> & { kind?: string };
  if (message.kind === "disconnect") {
    if (typeof message.reason !== "string" || !message.reason.trim()) {
      throw new DiscoveryIngestError("malformed", "Substreams disconnect reason is malformed.");
    }
    return { kind: "disconnect", reason: message.reason };
  }
  if (message.kind === "undo") {
    if (message.lastValidNumber == null || !message.lastValidHash || !message.cursor) {
      throw new DiscoveryIngestError("malformed", "Substreams undo message is missing required fields.");
    }
    return {
      kind: "undo",
      cursor: message.cursor,
      lastValidNumber: message.lastValidNumber,
      lastValidHash: message.lastValidHash,
    };
  }
  if (message.kind === "block") {
    if (!message.cursor || message.processedBlocks == null || message.egressBytes == null || !message.block) {
      throw new DiscoveryIngestError("malformed", "Substreams block message is missing required fields.");
    }
    if (!Number.isInteger(message.processedBlocks) || message.processedBlocks < 0) {
      throw new DiscoveryIngestError("malformed", "Substreams processed-block count is malformed.");
    }
    if (!Number.isInteger(message.egressBytes) || message.egressBytes < 0) {
      throw new DiscoveryIngestError("malformed", "Substreams egress byte count is malformed.");
    }
    return {
      kind: "block",
      cursor: message.cursor,
      processedBlocks: message.processedBlocks,
      egressBytes: message.egressBytes,
      replay: Boolean(message.replay),
      block: message.block,
    };
  }
  throw new DiscoveryIngestError("malformed", "Substreams message kind is not recognized.");
}

export class OfflineSubstreamsSession {
  readonly provider: SubstreamsProvider;
  readonly packageId = SHARED_SUBSTREAMS_PACKAGE_ID;
  status: SubstreamsSessionStatus = "idle";
  cursor: SubstreamsCursor | null = null;
  consumption: SubstreamsConsumption = emptyConsumption();
  readonly staged: NormalizedBlockRecord[] = [];
  private startedAt = Date.now();
  private lastHash: string | null = null;
  private lastNumber: bigint | null = null;
  private readonly graphQuota: GraphQuota | null;
  private readonly pinaxQuota: PinaxSharedQuotaLedger | null;

  constructor(
    readonly input: {
      provider: SubstreamsProvider;
      staging: SubstreamsStagingSink;
      checkpoint: IngestCheckpoint;
      coverage: HistoricalCoverageLedger;
      health: IngestProviderHealthTracker;
      envelope?: SubstreamsEnvelope;
      liveStream?: boolean;
      network?: "robinhood-mainnet" | "robinhood-sepolia";
      nowMs?: () => number;
    },
  ) {
    this.provider = input.provider;
    if (input.liveStream) refuseUnauthorizedSubstreamsActivation("live stream");
    const descriptor =
      input.provider === "graph-substreams"
        ? describeGraphTransport(input.network ?? "robinhood-mainnet")
        : describePinaxTransport(input.network ?? "robinhood-mainnet");
    assertLiveTransportUnauthorized(descriptor);
    this.graphQuota = input.provider === "graph-substreams" ? sharedGraphSubstreamsQuota() : null;
    this.pinaxQuota = input.provider === "pinax-substreams" ? sharedPinaxQuotaLedger() : null;
    this.startedAt = input.nowMs?.() ?? Date.now();
  }

  writeCanonical(): never {
    return adapterCanonicalWriteGuard();
  }

  open(resume?: string | SubstreamsCursor | null): void {
    if (this.status === "exhausted") {
      throw new DiscoveryIngestError("budget-exhausted", "Substreams session is exhausted. Checkpoint was not moved.");
    }
    if (this.status === "failed" && resume == null) {
      throw new DiscoveryIngestError("session-failed", "Substreams session failed closed. Reconnect from the preserved cursor.");
    }
    if (resume) {
      const cursor = typeof resume === "string" ? decodeSubstreamsCursor(resume) : resume;
      assertCursorProvider(cursor, this.provider);
      this.cursor = cursor;
      this.lastNumber = cursor.lastBlock;
      this.lastHash = cursor.lastHash;
    }
    this.status = "open";
  }

  disconnect(reason: string): void {
    this.status = "disconnected";
    this.input.health.recordFailure(this.provider, new Date().toISOString(), "disconnect", reason);
  }

  reconnect(resume?: string | SubstreamsCursor | null): void {
    if (this.status !== "disconnected" && this.status !== "failed") {
      throw new DiscoveryIngestError("session-state", "Substreams reconnect requires a disconnected session.");
    }
    this.open(resume ?? (this.cursor ? encodeSubstreamsCursor(this.cursor) : null));
  }

  async apply(raw: unknown): Promise<{ records: NormalizedBlockRecord[]; duplicate: boolean }> {
    if (this.input.liveStream) refuseUnauthorizedSubstreamsActivation("live stream");
    if (this.status === "idle") this.open();
    if (this.status === "disconnected") {
      throw new DiscoveryIngestError("session-disconnected", "Substreams session is disconnected. Checkpoint was not moved.");
    }
    if (this.status === "exhausted") {
      throw new DiscoveryIngestError("budget-exhausted", "Substreams session is exhausted. Checkpoint was not moved.");
    }
    if (this.status === "failed") {
      throw new DiscoveryIngestError("session-failed", "Substreams session failed closed. Reconnect from the preserved cursor.");
    }
    const elapsed = (this.input.nowMs?.() ?? Date.now()) - this.startedAt;
    if (this.input.envelope) assertEnvelope(this.consumption, this.input.envelope, elapsed);

    let message: SubstreamsStreamMessage;
    try {
      message = parseMessage(raw);
    } catch (error) {
      this.status = "failed";
      this.input.health.recordFailure(this.provider, new Date().toISOString(), "malformed", "Malformed Substreams payload.");
      throw error;
    }

    if (message.kind === "disconnect") {
      this.disconnect(message.reason);
      return { records: [], duplicate: false };
    }
    if (message.kind === "undo") {
      await this.applyUndo(message);
      return { records: [], duplicate: false };
    }
    return this.applyBlock(message);
  }

  preservedCheckpoint(): IngestCheckpoint {
    return this.input.checkpoint;
  }

  private charge(processedBlocks: number, egressBytes: number): void {
    if (this.input.envelope) {
      assertEnvelope(
        {
          ...this.consumption,
          processedBlocks: this.consumption.processedBlocks + processedBlocks,
          egressBytes: this.consumption.egressBytes + egressBytes,
        },
        this.input.envelope,
        (this.input.nowMs?.() ?? Date.now()) - this.startedAt,
      );
      if (this.provider === "pinax-substreams" && this.input.envelope.maxUsdMicro != null) {
        const projectedUsd =
          this.consumption.usdMicro + pinaxUsdMicroForConsumption(processedBlocks, egressBytes);
        if (projectedUsd > this.input.envelope.maxUsdMicro) {
          throw new DiscoveryIngestError("envelope-usd", "Substreams included-credit envelope would be exceeded.");
        }
      }
    }
    const held: Array<{ ledger: ProviderQuotaLedger; id: string }> = [];
    try {
      if (this.graphQuota) {
        const processed = this.graphQuota.processed.reserve({
          amount: processedBlocks,
          priority: "P2",
          domain: "discovery",
          workers: 1,
          streams: 1,
        });
        held.push({ ledger: this.graphQuota.processed, id: processed.id });
        const egress = this.graphQuota.egress.reserve({
          amount: egressBytes,
          priority: "P2",
          domain: "discovery",
          workers: 0,
          streams: 0,
        });
        held.push({ ledger: this.graphQuota.egress, id: egress.id });
        this.graphQuota.processed.commit(processed.id, processedBlocks);
        this.graphQuota.egress.commit(egress.id, egressBytes);
        held.length = 0;
      }
      if (this.pinaxQuota) {
        const blocks = this.pinaxQuota.reserveProcessedBlocks(processedBlocks, "P2");
        held.push({ ledger: this.pinaxQuota.ledger, id: blocks.id });
        const egress = this.pinaxQuota.reserveEgress(egressBytes, "P2");
        held.push({ ledger: this.pinaxQuota.ledger, id: egress.id });
        this.pinaxQuota.ledger.commit(blocks.id);
        this.pinaxQuota.ledger.commit(egress.id);
        held.length = 0;
      }
    } catch (error) {
      for (const reservation of held) reservation.ledger.release(reservation.id);
      this.status = "exhausted";
      this.input.health.recordFailure(this.provider, new Date().toISOString(), "budget-exhausted", "Substreams quota exhausted.");
      throw error;
    }
  }

  private async applyBlock(message: SubstreamsBlockMessage): Promise<{ records: NormalizedBlockRecord[]; duplicate: boolean }> {
    let records: NormalizedBlockRecord[];
    try {
      const extracted = extractFilteredBlock(message.block, "shared");
      records = normalizeSubstreamsWindow({
        source: this.provider,
        blocks: [extracted],
        deliveryId: `${this.provider}:${message.cursor}`,
        observedAt: new Date().toISOString(),
      });
    } catch (error) {
      this.status = "failed";
      this.input.health.recordFailure(this.provider, new Date().toISOString(), "malformed", "Malformed Substreams block.");
      throw error;
    }
    const record = records[0]!;
    const replayOfSeen = this.lastNumber != null && record.number <= this.lastNumber;
    if (replayOfSeen) {
      const stagedHash = await this.input.staging.hashAt(DISCOVERY_INGEST_CHAIN_ID, record.number, this.provider);
      if (stagedHash && stagedHash !== record.hash) {
        this.status = "failed";
        throw new DiscoveryIngestError("staging-fork", "Substreams replay hash does not match the staged block.");
      }
    }
    if (this.lastNumber != null && this.lastHash != null && !replayOfSeen) {
      if (record.number !== this.lastNumber + 1n || record.parentHash !== this.lastHash) {
        this.status = "failed";
        throw new DiscoveryIngestError("incomplete-response", "Substreams block is not contiguous and parent-linked.");
      }
    }
    if (message.replay && this.lastNumber != null && record.number > this.lastNumber + 1n) {
      this.status = "failed";
      throw new DiscoveryIngestError("incomplete-response", "Substreams replay skipped a block.");
    }
    this.charge(message.processedBlocks, message.egressBytes);
    const written = await this.input.staging.write(record);
    this.consumption.processedBlocks += message.processedBlocks;
    this.consumption.egressBytes += message.egressBytes;
    if (this.provider === "pinax-substreams") {
      this.consumption.usdMicro += pinaxUsdMicroForConsumption(message.processedBlocks, message.egressBytes);
    }
    if (message.replay || replayOfSeen) this.consumption.replayedBlocks += 1;
    else this.consumption.sourceBlocks += 1;
    if (!written.duplicate) this.staged.push(record);
    if (!replayOfSeen) {
      this.lastNumber = record.number;
      this.lastHash = record.hash;
      this.cursor = {
        provider: this.provider,
        packageId: this.packageId,
        lastBlock: record.number,
        lastHash: record.hash,
        opaque: message.cursor,
      };
    }
    this.input.health.recordSuccess(this.provider, record.observedAt);
    this.input.coverage.recordIncomplete(record.number, record.number);
    return { records, duplicate: written.duplicate || replayOfSeen };
  }

  private async applyUndo(message: SubstreamsUndoMessage): Promise<void> {
    const lastValidNumber = BigInt(message.lastValidNumber);
    const lastValidHash = message.lastValidHash.toLowerCase();
    if (this.input.checkpoint.lastBlock > lastValidNumber) {
      this.status = "failed";
      throw new DiscoveryIngestError(
        "reorg-beyond-checkpoint",
        "Substreams undo crossed the preserved checkpoint. Canonical rewind stays a writer responsibility.",
      );
    }
    const stagedHash = await this.input.staging.hashAt(DISCOVERY_INGEST_CHAIN_ID, lastValidNumber, this.provider);
    if (stagedHash && stagedHash !== lastValidHash) {
      this.status = "failed";
      throw new DiscoveryIngestError("undo-hash-mismatch", "Substreams undo last-valid hash does not match staging.");
    }
    const orphaned = await this.input.staging.orphanAbove(DISCOVERY_INGEST_CHAIN_ID, lastValidNumber, this.provider);
    this.staged.splice(0, this.staged.length, ...this.staged.filter((record) => record.number <= lastValidNumber));
    if (orphaned.length > 0) {
      const from = orphaned.reduce((min, record) => (record.number < min ? record.number : min), orphaned[0]!.number);
      const to = orphaned.reduce((max, record) => (record.number > max ? record.number : max), orphaned[0]!.number);
      this.input.coverage.recordGap(from, to);
    }
    this.lastNumber = lastValidNumber;
    this.lastHash = lastValidHash;
    this.cursor = {
      provider: this.provider,
      packageId: this.packageId,
      lastBlock: lastValidNumber,
      lastHash: lastValidHash,
      opaque: message.cursor,
    };
  }
}

export function memoryStagingSink(staging = new MemoryIngestStaging()): SubstreamsStagingSink {
  const written: NormalizedBlockRecord[] = [];
  return {
    write(record) {
      const result = staging.write(record);
      written.push(record);
      return result;
    },
    markOrphan(chainId, number, hash) {
      staging.markOrphan(chainId, number, hash);
    },
    hashAt(chainId, number, source) {
      const live = written.find(
        (record) =>
          record.chainId === chainId &&
          record.number === number &&
          record.source === source &&
          !staging.isOrphan(record),
      );
      return live?.hash.toLowerCase() ?? null;
    },
    orphanAbove(chainId, lastValidNumber, source) {
      const orphaned = written.filter(
        (record) =>
          record.chainId === chainId &&
          record.source === source &&
          record.number > lastValidNumber &&
          !staging.isOrphan(record),
      );
      for (const record of orphaned) staging.markOrphan(chainId, record.number, record.hash);
      return orphaned;
    },
  };
}

export function pgStagingSink(staging: PgIngestStaging, client: Client): SubstreamsStagingSink {
  return {
    write(record) {
      return staging.write(record);
    },
    markOrphan(chainId, number, hash) {
      return staging.markOrphan(chainId, number, hash);
    },
    async hashAt(chainId, number, source) {
      const result = await client.query<{ hash: string }>(
        `SELECT hash FROM "DiscoveryIngestStagingBlock"
         WHERE "chainId" = $1 AND number = $2 AND source = $3 AND orphan = false
         LIMIT 1`,
        [chainId, number.toString(), source],
      );
      return result.rows[0]?.hash.toLowerCase() ?? null;
    },
    async orphanAbove(chainId, lastValidNumber, source) {
      const result = await client.query<{ number: string; hash: string }>(
        `SELECT number::text AS number, hash FROM "DiscoveryIngestStagingBlock"
         WHERE "chainId" = $1 AND source = $2 AND orphan = false AND number > $3`,
        [chainId, source, lastValidNumber.toString()],
      );
      const orphaned: NormalizedBlockRecord[] = [];
      for (const row of result.rows) {
        await staging.markOrphan(chainId, BigInt(row.number), row.hash);
        orphaned.push({
          chainId,
          number: BigInt(row.number),
          hash: row.hash,
          parentHash: row.hash,
          timestamp: 0n,
          logs: [],
          receiptsPresent: false,
          source,
          deliveryId: "orphan",
          observedAt: new Date().toISOString(),
        });
      }
      return orphaned;
    },
  };
}
