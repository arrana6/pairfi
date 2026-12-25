/**
 * Authenticated ingest receiver contract.
 *
 * Persist staging before ACK. Never write canonical tables. Production
 * activation stays false. This module does not bind a public port.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { INGEST_RECEIVER_ACTIVATION_APPROVED } from "./controls";
import { assertNormalizedRecord } from "./normalize";
import type { PgIngestStaging } from "./pg-staging";
import { refuseCanonicalWrite } from "./staging";
import { DiscoveryIngestError, type NormalizedBlockRecord } from "./types";

export type IngestReceiverRequest = {
  secret: string;
  signature: string;
  body: string;
  records?: NormalizedBlockRecord[];
};

type SerializedRecord = Omit<NormalizedBlockRecord, "number" | "timestamp" | "logs"> & {
  number: string;
  timestamp: string;
  logs: Array<Omit<NormalizedBlockRecord["logs"][number], "blockNumber"> & { blockNumber: string }>;
};

function sign(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

function serializeRecord(record: NormalizedBlockRecord): SerializedRecord {
  const normalized = assertNormalizedRecord(record);
  return {
    ...normalized,
    number: normalized.number.toString(),
    timestamp: normalized.timestamp.toString(),
    logs: normalized.logs.map((log) => ({ ...log, blockNumber: log.blockNumber.toString() })),
  };
}

function reviveRecord(raw: SerializedRecord): NormalizedBlockRecord {
  return assertNormalizedRecord({
    ...raw,
    number: BigInt(raw.number),
    timestamp: BigInt(raw.timestamp),
    logs: raw.logs.map((log) => ({ ...log, blockNumber: BigInt(log.blockNumber) })),
  });
}

export function serializeIngestDelivery(deliveryId: string, records: NormalizedBlockRecord[]): string {
  if (!deliveryId.trim() || records.length === 0) {
    throw new DiscoveryIngestError("incomplete-response", "Receiver refuses an empty delivery.");
  }
  return JSON.stringify({ deliveryId, records: records.map(serializeRecord) });
}

export function parseIngestDelivery(body: string): { deliveryId: string; records: NormalizedBlockRecord[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new DiscoveryIngestError("receiver-auth", "Ingest receiver body is not authenticated JSON.");
  }
  if (!parsed || typeof parsed !== "object" || !("deliveryId" in parsed) || !("records" in parsed)) {
    throw new DiscoveryIngestError("receiver-auth", "Ingest receiver body is missing authenticated records.");
  }
  const deliveryId = String((parsed as { deliveryId: unknown }).deliveryId ?? "");
  const records = (parsed as { records: unknown }).records;
  if (!deliveryId.trim() || !Array.isArray(records) || records.length === 0) {
    throw new DiscoveryIngestError("incomplete-response", "Receiver refuses an empty delivery.");
  }
  return { deliveryId, records: records.map((record) => reviveRecord(record as SerializedRecord)) };
}

export function signIngestDelivery(secret: string, body: string): string {
  if (!secret.trim()) {
    throw new DiscoveryIngestError("receiver-auth", "Ingest receiver secret is missing.");
  }
  return sign(secret, body);
}

export function authenticateIngestDelivery(input: { secret: string; signature: string; body: string }): void {
  if (INGEST_RECEIVER_ACTIVATION_APPROVED) {
    throw new DiscoveryIngestError("receiver-activation", "Production ingest receiver activation is not approved.");
  }
  if (!input.secret.trim() || !input.signature.trim()) {
    throw new DiscoveryIngestError("receiver-auth", "Ingest receiver authentication failed.");
  }
  const expected = Buffer.from(sign(input.secret, input.body), "hex");
  const provided = Buffer.from(input.signature, "hex");
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    throw new DiscoveryIngestError("receiver-auth", "Ingest receiver authentication failed.");
  }
}

export async function receiveAuthenticatedWindow(
  staging: PgIngestStaging,
  request: IngestReceiverRequest,
): Promise<{ accepted: number; duplicates: number }> {
  authenticateIngestDelivery(request);
  const parsed = parseIngestDelivery(request.body);
  if (request.records) {
    if (request.records.length !== parsed.records.length) {
      throw new DiscoveryIngestError("receiver-auth", "Authenticated body does not match the staged records.");
    }
    for (let index = 0; index < parsed.records.length; index += 1) {
      if (JSON.stringify(serializeRecord(parsed.records[index]!)) !== JSON.stringify(serializeRecord(request.records[index]!))) {
        throw new DiscoveryIngestError("receiver-auth", "Authenticated body does not match the staged records.");
      }
    }
  }
  let accepted = 0;
  let duplicates = 0;
  for (const record of parsed.records) {
    const result = await staging.write(record);
    if (result.duplicate) duplicates += 1;
    else accepted += 1;
  }
  return { accepted, duplicates };
}

export function receiverCanonicalWriteGuard(): never {
  return refuseCanonicalWrite("CanonicalBlock");
}
