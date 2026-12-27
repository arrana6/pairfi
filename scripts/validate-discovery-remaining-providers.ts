/**
 * Offline remaining-provider validation for dRPC, Validation Cloud, QuickNode, and Goldsky.
 * No live RPC, subscription, stream, pipeline, writer, or database.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

import {
  DRPC_PROBE_METHODS,
  VALIDATION_CLOUD_PROBE_HTTPS_METHODS,
  capabilityProbePlan,
  dryRunCapabilityProbe,
  redactProbeSecrets,
  refuseLiveCapabilityProbe,
} from "../lib/discovery/ingest/capability-probe";
import {
  DRPC_RPC_CONTRACT,
  GOLDSKY_RAW_BLOCKS_LOGS_CONTRACT,
  QUICKNODE_BLOCK_RECEIPTS_CONTRACT,
  VALIDATION_CLOUD_RPC_CONTRACT,
} from "../lib/discovery/ingest/capabilities";
import {
  documentedMethodCu,
  conservativeMethodCu,
  estimateProbeCu,
  quicknodeStreamCredits,
  VALIDATION_CLOUD_ROBINHOOD_GETLOGS_MAX_BLOCKS,
  VALIDATION_CLOUD_WSS_NOTIFICATION_CU,
} from "../lib/discovery/ingest/provider-weights";
import { DiscoveryIngestBudget, ingestMethodCu, refuseNonRpcBudgetCharge } from "../lib/discovery/ingest/budget";
import { documentedFreeQuotaPolicies, ProviderQuotaLedger } from "../lib/discovery/ingest/quota";
import { resolveCapabilityRoute } from "../lib/discovery/ingest/routing";
import { DiscoveryIngestError } from "../lib/discovery/ingest/types";
import { normalizeDrpcRpcWindow, normalizeValidationCloudRpcWindow } from "../lib/discovery/ingest/adapters/rpc-providers";
import { normalizeGoldskyRawBlocksAndLogs } from "../lib/discovery/ingest/adapters/goldsky-raw-blocks-logs";
import { normalizeQuickNodeBlockWithReceipts } from "../lib/discovery/ingest/adapters/quicknode-block-receipts";

const HASH = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

function caseMethodWeights() {
  assert.equal(documentedMethodCu("drpc-rpc", "eth_chainId"), 0);
  assert.equal(conservativeMethodCu("drpc-rpc", "eth_chainId"), 10);
  assert.equal(documentedMethodCu("drpc-rpc", "eth_getLogs"), 20);
  assert.equal(documentedMethodCu("drpc-rpc", "eth_unknown"), 20);
  assert.equal(documentedMethodCu("validation-cloud-rpc", "eth_chainId"), 10);
  assert.equal(documentedMethodCu("validation-cloud-rpc", "eth_getLogs"), 80);
  assert.equal(documentedMethodCu("validation-cloud-rpc", "eth_getBlockReceipts"), 40);
  assert.equal(documentedMethodCu("validation-cloud-rpc", "eth_unknown"), 80);
  assert.equal(VALIDATION_CLOUD_ROBINHOOD_GETLOGS_MAX_BLOCKS, 2_000n);
  const drpc = estimateProbeCu("drpc-rpc", DRPC_PROBE_METHODS);
  assert.equal(drpc.documentedCu, 140);
  assert.equal(drpc.conservativeCu, 188);
  const validation = estimateProbeCu("validation-cloud-rpc", [
    ...VALIDATION_CLOUD_PROBE_HTTPS_METHODS,
    "eth_subscribe",
    "eth_unsubscribe",
  ]);
  assert.equal(validation.documentedCu, 430);
  assert.equal(validation.conservativeCu, 538);
  assert.equal(VALIDATION_CLOUD_WSS_NOTIFICATION_CU, 10);
  assert.equal(quicknodeStreamCredits("block-with-receipts", 100), 4_000);
}

function caseProbeBoundsAndRefusal() {
  for (const provider of ["drpc-rpc", "validation-cloud-rpc", "quicknode-block-receipts", "goldsky-raw-blocks-logs"] as const) {
    const plan = dryRunCapabilityProbe(provider);
    assert.equal(plan.liveExecution, "refused");
    assert.equal(plan.chainId, 4663);
    assert.equal(plan.maxConcurrency, 1);
    assert.equal(plan.maxRetries, 0);
    assert.equal(plan.maxWallClockMs, 600_000);
    assert.throws(
      () => refuseLiveCapabilityProbe(provider),
      (error: unknown) => error instanceof DiscoveryIngestError && error.code === "capability-probe-refused",
    );
    assert.throws(
      () =>
        refuseLiveCapabilityProbe(provider, {
          DISCOVERY_CAPABILITY_PROBE_LIVE: "true",
          DISCOVERY_CAPABILITY_PROBE_OWNER_APPROVAL: "true",
          DISCOVERY_DRPC_FREE_CUTOFF_CONFIRMED: "true",
          DISCOVERY_VALIDATION_CLOUD_FREE_CUTOFF_CONFIRMED: "true",
          DISCOVERY_QUICKNODE_HARD_LIMIT_CONFIRMED: "true",
          DISCOVERY_GOLDSKY_HARD_LIMIT_CONFIRMED: "true",
        }),
      /refused/,
    );
  }
  assert.equal(capabilityProbePlan("drpc-rpc").maxHttpsRequests, 12);
  assert.equal(capabilityProbePlan("validation-cloud-rpc").maxWssSubscriptions, 1);
  assert.equal(capabilityProbePlan("validation-cloud-rpc").maxWssNotifications, 8);
  assert.equal(capabilityProbePlan("quicknode-block-receipts").maxHttpsRequests, 0);
  assert.equal(capabilityProbePlan("goldsky-raw-blocks-logs").maxHttpsRequests, 0);
  const redacted = redactProbeSecrets("failed https://lb.drpc.live/robinhood/SECRETKEY and wss://example/v1/wss/SECRET");
  assert.equal(redacted.includes("SECRET"), false);
  assert.equal(redacted.includes("https://"), false);
}

function caseQuotaAndRoutingUnchanged() {
  const drpc = documentedFreeQuotaPolicies().find((policy) => policy.provider === "drpc-rpc");
  const validation = documentedFreeQuotaPolicies().find((policy) => policy.provider === "validation-cloud-rpc");
  const quicknode = documentedFreeQuotaPolicies().find((policy) => policy.provider === "quicknode-block-receipts");
  const goldsky = documentedFreeQuotaPolicies().find((policy) => policy.provider === "goldsky-raw-blocks-logs");
  assert.equal(drpc?.hardLimit, 50_000_000);
  assert.equal(validation?.hardLimit, 50_000_000);
  assert.equal(quicknode?.hardLimit, null);
  assert.equal(goldsky?.hardLimit, null);
  assert.throws(
    () => new ProviderQuotaLedger("discovery", quicknode!).reserve({ amount: 1, priority: "P0", domain: "discovery" }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "hard-limit-unestablished",
  );
  assert.throws(
    () => new ProviderQuotaLedger("discovery", goldsky!).reserve({ amount: 1, priority: "P0", domain: "discovery" }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "hard-limit-unestablished",
  );
  for (const provider of ["drpc-rpc", "validation-cloud-rpc"] as const) {
    const route = resolveCapabilityRoute("historicalIngestion", {
      DISCOVERY_INGEST_PROFILE: "alternative-provider",
      DISCOVERY_INGEST_HISTORICAL_PROVIDER: provider,
    });
    assert.equal(route.status, "unavailable");
  }
  assert.equal(DRPC_RPC_CONTRACT.archiveHeaders, "unprobed");
  assert.equal(VALIDATION_CLOUD_RPC_CONTRACT.archiveHeaders, "unprobed");
  assert.equal(QUICKNODE_BLOCK_RECEIPTS_CONTRACT.capabilities.liveIngestion.availability, "unavailable");
  assert.equal(GOLDSKY_RAW_BLOCKS_LOGS_CONTRACT.capabilities.liveIngestion.availability, "unavailable");
}

function caseBillingWeightSafeguards() {
  assert.equal(ingestMethodCu("alchemy-rpc", "eth_getLogs"), 60);
  assert.equal(ingestMethodCu("drpc-rpc", "eth_getLogs"), 20);
  assert.equal(ingestMethodCu("drpc-rpc", "eth_chainId"), 10);
  assert.equal(ingestMethodCu("validation-cloud-rpc", "eth_getLogs"), 80);
  const alchemy = new DiscoveryIngestBudget(300, 100);
  alchemy.charge("eth_getLogs");
  assert.equal(alchemy.usedCu, 60);
  const drpc = new DiscoveryIngestBudget(25, 100, "drpc-rpc");
  drpc.charge("eth_getLogs");
  drpc.charge("eth_chainId");
  assert.equal(drpc.usedCu, 30);
  const validation = new DiscoveryIngestBudget(120, 200, "validation-cloud-rpc");
  validation.charge("eth_getLogs");
  assert.equal(validation.usedCu, 80);
  assert.throws(
    () => refuseNonRpcBudgetCharge("quicknode-block-receipts"),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "budget-provider-mismatch",
  );
  assert.throws(
    () => refuseNonRpcBudgetCharge("goldsky-raw-blocks-logs"),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "budget-provider-mismatch",
  );
  const validationLedger = new ProviderQuotaLedger(
    "discovery",
    documentedFreeQuotaPolicies().find((policy) => policy.provider === "validation-cloud-rpc")!,
  );
  const hold = validationLedger.reserve({ amount: 80, priority: "P0", domain: "discovery" });
  validationLedger.commit(hold.id);
  assert.equal(validationLedger.used, 80);
}

function caseFixtureCompatibility() {
  const drpc = normalizeDrpcRpcWindow({
    blocks: [
      { number: 100, hash: HASH(100), parentHash: HASH(99), timestamp: 1 },
      { number: 101, hash: HASH(101), parentHash: HASH(100), timestamp: 2 },
    ],
    logs: [],
    receiptsPresent: true,
    deliveryId: "drpc-fixture",
    observedAt: "2026-12-25T00:00:00.000Z",
  });
  const validation = normalizeValidationCloudRpcWindow({
    blocks: [
      { number: 100, hash: HASH(100), parentHash: HASH(99), timestamp: 1 },
      { number: 101, hash: HASH(101), parentHash: HASH(100), timestamp: 2 },
    ],
    logs: [],
    receiptsPresent: true,
    deliveryId: "vc-fixture",
    observedAt: "2026-12-25T00:00:00.000Z",
  });
  assert.equal(drpc[0]?.source, "drpc-rpc");
  assert.equal(validation[0]?.source, "validation-cloud-rpc");
  assert.equal(drpc[0]?.chainId, 4663);
  assert.throws(
    () =>
      normalizeDrpcRpcWindow({
        blocks: [],
        logs: [],
        receiptsPresent: true,
        deliveryId: "drpc-empty",
        observedAt: "2026-12-25T00:00:00.000Z",
      }),
    /empty/,
  );
  assert.throws(
    () =>
      normalizeValidationCloudRpcWindow({
        blocks: [
          { number: 100, hash: HASH(100), parentHash: HASH(99), timestamp: 1 },
          { number: 102, hash: HASH(102), parentHash: HASH(101), timestamp: 2 },
        ],
        logs: [],
        receiptsPresent: true,
        deliveryId: "vc-gap",
        observedAt: "2026-12-25T00:00:00.000Z",
      }),
    /contiguous/,
  );
  assert.throws(
    () =>
      normalizeDrpcRpcWindow({
        blocks: [{ number: 100, hash: HASH(100), parentHash: HASH(99), timestamp: 1 }],
        logs: [
          {
            address: "0x0000000000000000000000000000000000000001",
            topics: [],
            data: "0x",
            logIndex: 0,
            transactionHash: HASH(1),
            blockNumber: 101,
            blockHash: HASH(101),
          },
        ],
        receiptsPresent: true,
        deliveryId: "drpc-orphan",
        observedAt: "2026-12-25T00:00:00.000Z",
      }),
    /does not belong/,
  );
  const quicknode = normalizeQuickNodeBlockWithReceipts({
    block: { number: 100, hash: HASH(100), parentHash: HASH(99), timestamp: 1 },
    receipts: [],
    deliveryId: "qn-fixture",
    observedAt: "2026-12-25T00:00:00.000Z",
  });
  assert.equal(quicknode.receiptsPresent, true);
  assert.equal(quicknode.logs.length, 0);
  const goldsky = normalizeGoldskyRawBlocksAndLogs({
    blocks: [{ number: 100, hash: HASH(100), parent_hash: HASH(99), timestamp: 1 }],
    logs: [],
    deliveryId: "gs-fixture",
    observedAt: "2026-12-25T00:00:00.000Z",
  });
  assert.equal(goldsky[0]?.receiptsPresent, false);
  const goldskyDeleted = normalizeGoldskyRawBlocksAndLogs({
    blocks: [
      { number: 100, hash: HASH(100), parent_hash: HASH(99), timestamp: 1, _gs_op: "i" },
      { number: 101, hash: HASH(101), parent_hash: HASH(100), timestamp: 2, _gs_op: "d" },
    ],
    logs: [
      {
        address: "0x0000000000000000000000000000000000000001",
        topics: [],
        data: "0x",
        logIndex: 0,
        transactionHash: HASH(1),
        blockNumber: 100,
        blockHash: HASH(100),
        _gs_op: "d",
      },
    ],
    deliveryId: "gs-delete",
    observedAt: "2026-12-25T00:00:00.000Z",
  });
  assert.equal(goldskyDeleted.length, 1);
  assert.equal(goldskyDeleted[0]?.number, 100n);
  assert.equal(goldskyDeleted[0]?.logs.length, 0);
  assert.throws(
    () =>
      normalizeGoldskyRawBlocksAndLogs({
        blocks: [],
        logs: [],
        deliveryId: "gs-logs-only",
        observedAt: "2026-12-25T00:00:00.000Z",
      }),
    /Raw Blocks/,
  );
  assert.throws(
    () =>
      normalizeGoldskyRawBlocksAndLogs({
        blocks: [
          { number: 100, hash: HASH(100), parent_hash: HASH(99), timestamp: 1 },
          { number: 102, hash: HASH(102), parent_hash: HASH(101), timestamp: 2 },
        ],
        logs: [],
        deliveryId: "gs-gap",
        observedAt: "2026-12-25T00:00:00.000Z",
      }),
    /contiguous and parent-linked/,
  );
  assert.throws(
    () =>
      normalizeQuickNodeBlockWithReceipts({
        block: { number: 100, hash: HASH(100), parentHash: HASH(99), timestamp: 1 },
        receipts: undefined as never,
        deliveryId: "qn-missing-receipts",
        observedAt: "2026-12-25T00:00:00.000Z",
      }),
    /receipts array/,
  );
}

function caseRunnerDryRunAndLiveRefusal() {
  const runner = resolve("scripts/discovery-capability-probe/run.ts");
  const dry = spawnSync("pnpm", ["exec", "tsx", runner, "drpc-rpc"], { encoding: "utf8" });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /"mode": "dry-run"/);
  assert.match(dry.stdout, /"liveExecution": "refused"/);
  assert.equal(dry.stdout.includes("https://"), false);
  const live = spawnSync("pnpm", ["exec", "tsx", runner, "validation-cloud-rpc", "--live"], { encoding: "utf8" });
  assert.equal(live.status, 1);
  assert.match(live.stderr, /refused/);
  assert.equal(`${live.stdout}${live.stderr}`.includes("validationcloud.io"), false);
  const liveUpper = spawnSync("pnpm", ["exec", "tsx", runner, "drpc-rpc"], {
    encoding: "utf8",
    env: { ...process.env, DISCOVERY_CAPABILITY_PROBE_LIVE: "TRUE" },
  });
  assert.equal(liveUpper.status, 1);
  assert.match(liveUpper.stderr, /refused/);
}

function main() {
  const cases: Array<[string, () => void]> = [
    ["method weights and conservative estimates", caseMethodWeights],
    ["probe bounds and live refusal", caseProbeBoundsAndRefusal],
    ["quota and routing remain fail-closed", caseQuotaAndRoutingUnchanged],
    ["billing-weight safeguards", caseBillingWeightSafeguards],
    ["fixture compatibility with staging contracts", caseFixtureCompatibility],
    ["runner dry-run and live refusal", caseRunnerDryRunAndLiveRefusal],
  ];
  for (const [name, run] of cases) {
    run();
    console.log(`PASS ${name}`);
  }
  console.log("PASS discovery remaining-provider offline validation");
}

main();
