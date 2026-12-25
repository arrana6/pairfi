/**
 * Opaque Substreams cursor helpers.
 *
 * Cursors are provider-scoped. They are not canonical checkpoints and they
 * never rewind a durable staging checkpoint.
 */
import { parseBlockNumber, requireHash } from "../normalize";
import { DiscoveryIngestError, type IngestProviderId } from "../types";
import { SHARED_SUBSTREAMS_PACKAGE_ID } from "./package";

export type SubstreamsCursor = {
  provider: Extract<IngestProviderId, "graph-substreams" | "pinax-substreams">;
  packageId: string;
  lastBlock: bigint;
  lastHash: string;
  opaque: string;
};

export function encodeSubstreamsCursor(cursor: SubstreamsCursor): string {
  return [
    cursor.provider,
    cursor.packageId,
    cursor.lastBlock.toString(),
    cursor.lastHash.toLowerCase(),
    cursor.opaque,
  ].join("|");
}

export function decodeSubstreamsCursor(raw: string): SubstreamsCursor {
  const parts = raw.split("|");
  if (parts.length !== 5) {
    throw new DiscoveryIngestError("malformed-cursor", "Substreams cursor is malformed.");
  }
  const [provider, packageId, lastBlock, lastHash, opaque] = parts;
  if (provider !== "graph-substreams" && provider !== "pinax-substreams") {
    throw new DiscoveryIngestError("malformed-cursor", "Substreams cursor provider is not recognized.");
  }
  if (packageId !== SHARED_SUBSTREAMS_PACKAGE_ID) {
    throw new DiscoveryIngestError("malformed-cursor", "Substreams cursor package does not match the shared package.");
  }
  if (!opaque) {
    throw new DiscoveryIngestError("malformed-cursor", "Substreams cursor is missing the provider opaque token.");
  }
  return {
    provider,
    packageId,
    lastBlock: parseBlockNumber(lastBlock ?? ""),
    lastHash: requireHash(lastHash, "Substreams cursor hash"),
    opaque,
  };
}

export function assertCursorProvider(
  cursor: SubstreamsCursor,
  provider: SubstreamsCursor["provider"],
): void {
  if (cursor.provider !== provider) {
    throw new DiscoveryIngestError("cursor-provider-mismatch", "Substreams cursor belongs to a different provider.");
  }
}
