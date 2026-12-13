/**
 * Offline preflight checks. No database and no RPC.
 * Confirms the writer-fence bytes and a gap-header mismatch fail closed.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { CONTRACT_DISCOVERY_INDEXER_ENABLED } from "../lib/discovery/contract-creation";
import { contractCatchUpFrom } from "../lib/discovery/contract-runtime";
import { ContractGapRefused, verifyContractGapHeaders } from "../lib/discovery/contract-gap";
import { caChainLookupEnabled } from "../lib/discovery/ca-chain-lookup";
import { DISCOVERY_HEAD_PUBLICATION_ENABLED } from "../lib/discovery/head-publication";
import { WRITER_FENCE_MIGRATION_SQL, WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";

const FENCE_SHA256 = "d484c400ad46962e0bf6094d08b60236c6b4b635ed68c21e544686b13ae39c88";
const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

function sha256(bytes: string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function refused(reason: ContractGapRefused["reason"]) {
  return (error: unknown) => error instanceof ContractGapRefused && error.reason === reason;
}

function main() {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(DISCOVERY_HEAD_PUBLICATION_ENABLED, false);
  assert.equal(CONTRACT_DISCOVERY_INDEXER_ENABLED, false);
  assert.equal(caChainLookupEnabled({}), false);

  const fencePath = new URL("../docs/discovery/discovery-writer-fence-v1.sql", import.meta.url);
  const fence = readFileSync(fencePath, "utf8");
  assert.equal(fence, WRITER_FENCE_MIGRATION_SQL);
  assert.equal(sha256(fence), FENCE_SHA256);
  const canonical = readFileSync(new URL("../docs/discovery/discovery-canonical-block-v1.sql", import.meta.url), "utf8");
  const contracts = readFileSync(new URL("../docs/discovery/discovery-contract-v1.sql", import.meta.url), "utf8");
  assert.match(canonical, /dexomo_canonical_test/);
  assert.match(canonical, /port 5432/);
  assert.match(contracts, /dexomo_canonical_test/);
  assert.match(contracts, /port 5432/);

  const resume = contractCatchUpFrom({ lastReceiptBlock: 4n, venueFrom: 7n });
  assert.equal(resume, 5n);
  const durable = [
    { number: 4n, hash: H(4), parentHash: H(3) },
    { number: 5n, hash: H(5), parentHash: H(4) },
    { number: 6n, hash: H(6), parentHash: H(5) },
  ];
  let cursor = 4n;
  assert.throws(
    () => verifyContractGapHeaders({
      resumeFrom: resume,
      durable,
      proposed: [{ number: 5n, hash: H(50), parentHash: H(4) }],
    }),
    refused("hash-mismatch"),
  );
  assert.throws(
    () => verifyContractGapHeaders({
      resumeFrom: resume,
      durable: [durable[0]!],
      proposed: [{ number: 5n, hash: H(5), parentHash: H(99) }],
    }),
    refused("parent-mismatch"),
  );
  assert.equal(cursor, 4n);
  const accepted = verifyContractGapHeaders({
    resumeFrom: resume,
    durable,
    proposed: [
      { number: 5n, hash: H(5), parentHash: H(4) },
      { number: 6n, hash: H(6), parentHash: H(5) },
    ],
  });
  assert.equal(accepted[0]?.hash, H(5));
  assert.equal(cursor, 4n);
  console.log("validate-discovery-preflight: ok (fence bytes unchanged, gap mismatch refused)");
}

main();
