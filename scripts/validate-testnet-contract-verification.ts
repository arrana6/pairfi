/**
 * Offline tests for Robinhood testnet Blockscout verification helpers.
 * Mocks Blockscout HTTP. Does not send transactions or read private keys.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, type Address, type Hex } from "viem";
import {
  architectureFromEvidence,
  assertTestnetChainId,
  buildStandardJsonInput,
  classifyBlockscoutText,
  contractNameForBlockscoutV2,
  createTokenVerificationScheduler,
  detectEip1167Clone,
  encodePairFiTokenConstructorArgs,
  extractBuildSettings,
  extractConstructorArgsFromCreation,
  isRetryableHttpStatus,
  matchPairFiTokenBytecode,
  parseFoundryToml,
  pairFiTokenArtifactPath,
  recoverConstructorArgs,
} from "@/lib/verification";
import { VerificationError } from "@/lib/verification/types";
import { BlockscoutClient } from "@/lib/verification/blockscout";
import { applyOnChainImmutables, stripSolcMetadata } from "@/lib/verification/bytecode";
import { EIP1167_PREFIX, EIP1167_SUFFIX } from "@/lib/verification/constants";

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function testArchitectureDetection() {
  const runtime = "0x608060405234801561000f575f80fd5b50";
  const create = architectureFromEvidence({ runtimeBytecode: runtime, creationInternalType: "create" });
  assert.equal(create.type, "CREATE");
  assert.equal(create.proxyOrClone, false);
  assert.equal(create.identicalRuntimeAcrossTokens, false);

  const create2 = architectureFromEvidence({ runtimeBytecode: runtime, creationInternalType: "create2" });
  assert.equal(create2.type, "CREATE2");

  const impl = "0x1111111111111111111111111111111111111111";
  const cloneCode = `0x${EIP1167_PREFIX}${impl.slice(2).toLowerCase()}${EIP1167_SUFFIX}`;
  assert.equal(detectEip1167Clone(cloneCode), getAddress(impl));
  const clone = architectureFromEvidence({ runtimeBytecode: cloneCode });
  assert.equal(clone.type, "EIP-1167");
  assert.equal(clone.proxyOrClone, true);
  assert.equal(clone.implementation, getAddress(impl));

  const erc1967 = architectureFromEvidence({
    runtimeBytecode: runtime,
    implementationSlot: `0x${"00".repeat(12)}${impl.slice(2)}`,
  });
  assert.equal(erc1967.type, "ERC1967");
  assert.equal(erc1967.implementation, getAddress(impl));
}

function testBuildInfoExtraction() {
  const toml = read("contracts/foundry.toml");
  const parsed = parseFoundryToml(toml);
  assert.equal(parsed.solcVersion, "0.8.26");
  assert.equal(parsed.optimizer, true);
  assert.equal(parsed.optimizerRuns, 200);
  assert.equal(parsed.viaIR, false);
  assert.equal(parsed.evmVersion, "cancun");

  const artifactPath = pairFiTokenArtifactPath(join(ROOT, "contracts"));
  if (!existsSync(artifactPath)) {
    throw new Error("PairFiToken artifact missing; compile contracts before this check");
  }
  const artifact = JSON.parse(readFileSync(artifactPath, "utf8"));
  const settings = extractBuildSettings(artifact);
  assert.equal(settings.solidityCompiler, "0.8.26+commit.8a97fa7a");
  assert.equal(settings.blockscoutCompilerVersion, "v0.8.26+commit.8a97fa7a");
  assert.equal(settings.optimizer, true);
  assert.equal(settings.optimizerRuns, 200);
  assert.equal(settings.viaIR, false);
  assert.equal(settings.evmVersion, "cancun");
  assert.equal(settings.bytecodeHash, "ipfs");
  assert.equal(settings.sourcePath, "src/tokens/PairFiToken.sol");
  assert.equal(settings.contractName, "PairFiToken");
  assert.deepEqual(settings.libraries, {});
  assert.equal(contractNameForBlockscoutV2(settings), "PairFiToken");
  const standardJson = buildStandardJsonInput(join(ROOT, "contracts"), artifact);
  assert.deepEqual(standardJson.settings.outputSelection, { "*": { "": ["*"], "*": ["*"] } });
  assert.equal(standardJson.settings.viaIR, false);
  assert.equal(standardJson.settings.evmVersion, "cancun");
}

function testConstructorArgExtraction() {
  const creator = "0x253e0a8A2D02B50c1F3B370350c4D290a266D5f3" as Address;
  const recipient = "0x16E0362187c31a35eed7D46c41c0B66aDC3EBf49" as Address;
  const encoded = encodePairFiTokenConstructorArgs({
    name: "test",
    symbol: "TEST",
    totalSupply: 1000000000000000000000000000n,
    creator,
    recipient,
  });
  const local = "0x60806040";
  const remote = `${local}${encoded.encoded.slice(2)}` as Hex;
  assert.equal(extractConstructorArgsFromCreation(local, remote), encoded.encoded);
  const recovered = recoverConstructorArgs({
    localCreationBytecode: local,
    onChainCreationBytecode: remote,
    name: "test",
    symbol: "TEST",
    totalSupply: 1000000000000000000000000000n,
    creator,
    recipient,
  });
  assert.equal(recovered.encoded, encoded.encoded);
}

function testBytecodeMatching() {
  const template = "0x1111111111111111111111111111111111111111111111111111111111111111aaaa";
  const creatorWord = "000000000000000000000000253e0a8a2d02b50c1f3b370350c4d290a266d5f3";
  const onChain = `0x${creatorWord}aaaa` as Hex;
  const filled = applyOnChainImmutables(template, onChain, { creator: [{ start: 0, length: 32 }] });
  assert.equal(filled, onChain);
  const match = matchPairFiTokenBytecode({
    localRuntime: template,
    onChainRuntime: onChain,
    localCreation: "0x01",
    onChainCreation: "0x01abcd",
    constructorArgs: "0xabcd",
    immutableReferences: { creator: [{ start: 0, length: 32 }] },
  });
  assert.equal(match.runtimeMatch, true);
  assert.equal(match.creationMatch, true);
  assert.equal(stripSolcMetadata("0xa264697066735822dead").endsWith("dead"), false);
}

function testBlockscoutResponseHandling() {
  assert.equal(classifyBlockscoutText("Pass - Verified").outcome, "VERIFIED");
  assert.equal(classifyBlockscoutText("Pending in queue").outcome, "PENDING");
  assert.equal(classifyBlockscoutText("Smart-contract verification started").outcome, "PENDING");
  assert.equal(classifyBlockscoutText("Fail - Unable to verify").code, "UNKNOWN_FAILURE");
  assert.equal(classifyBlockscoutText("Compiler version mismatch").code, "COMPILER_MISMATCH");
  assert.equal(classifyBlockscoutText("bytecode does not match").code, "BYTECODE_MISMATCH");
  assert.equal(classifyBlockscoutText("Invalid constructor arguments").code, "CONSTRUCTOR_ARGS_MISMATCH");
  assert.equal(classifyBlockscoutText("rate limit exceeded").code, "RATE_LIMITED");
  assert.equal(classifyBlockscoutText("rate limit exceeded").retryable, true);
  assert.equal(classifyBlockscoutText("invalid apikey").code, "INVALID_API_CONFIG");
  assert.equal(isRetryableHttpStatus(429), true);
  assert.equal(isRetryableHttpStatus(503), true);
  assert.equal(isRetryableHttpStatus(400), false);
}

async function testAlreadyVerified() {
  assert.equal(classifyBlockscoutText("Smart-contract already verified.").outcome, "ALREADY_VERIFIED");
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/addresses/") && url.includes("/internal-transactions")) {
      return new Response(JSON.stringify({ items: [{ type: "create", created_contract: { hash: "0x7C4f7a54A8B60Fa31FAe2363aAda7DE3b3e00030" } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("/addresses/")) {
      return new Response(
        JSON.stringify({
          is_verified: true,
          hash: "0x7C4f7a54A8B60Fa31FAe2363aAda7DE3b3e00030",
          proxy_type: null,
          implementations: [],
          creation_transaction_hash: "0x2a47f511a07f18000d88dc2a5d975ba0fa84cb38d21e4b2132689871489c45df",
          creator_address_hash: "0xdc171FCbCCbb478641f976409249Acb2ef4Fd617",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/smart-contracts/")) {
      return new Response(
        JSON.stringify({
          is_verified: true,
          is_fully_verified: true,
          is_partially_verified: false,
          proxy_type: null,
          implementations: [],
          name: "PairFiToken",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    throw new Error(`unexpected url ${url}`);
  };
  const client = new BlockscoutClient({ fetchImpl });
  const state = await client.readContractState("0x7C4f7a54A8B60Fa31FAe2363aAda7DE3b3e00030");
  assert.equal(state.sourceVerified, true);
  assert.equal(state.fullyVerified, true);
  assert.equal(state.partiallyVerified, false);
  assert.equal(state.proxyDetected, false);

  const submitted = await new BlockscoutClient({
    fetchImpl: async () =>
      new Response(JSON.stringify({ status: "0", message: "NOTOK", result: "Already Verified" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  }).submitStandardJson({
    address: "0x7C4f7a54A8B60Fa31FAe2363aAda7DE3b3e00030",
    compilerVersion: "v0.8.26+commit.8a97fa7a",
    contractName: "src/tokens/PairFiToken.sol:PairFiToken",
    standardJson: {
      language: "Solidity",
      sources: { "src/tokens/PairFiToken.sol": { content: "contract PairFiToken {}" } },
      settings: {
        optimizer: { enabled: true, runs: 200 },
        evmVersion: "cancun",
        viaIR: false,
        metadata: { bytecodeHash: "ipfs", appendCBOR: true, useLiteralContent: false },
        remappings: [],
        libraries: {},
        outputSelection: {},
      },
    },
    constructorArgs: "0x",
  });
  assert.equal(submitted.alreadyVerified, true);

  const queued = await new BlockscoutClient({
    fetchImpl: async () =>
      new Response(JSON.stringify({ status: "1", message: "OK", result: "7c4f7a54a8b60fa31fae2363aada7de3b3e000306aac3204" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  }).submitStandardJson({
    address: "0x7C4f7a54A8B60Fa31FAe2363aAda7DE3b3e00030",
    compilerVersion: "v0.8.26+commit.8a97fa7a",
    contractName: "src/tokens/PairFiToken.sol:PairFiToken",
    standardJson: {
      language: "Solidity",
      sources: { "src/tokens/PairFiToken.sol": { content: "contract PairFiToken {}" } },
      settings: {
        optimizer: { enabled: true, runs: 200 },
        evmVersion: "cancun",
        viaIR: false,
        metadata: { bytecodeHash: "ipfs", appendCBOR: true, useLiteralContent: false },
        remappings: [],
        libraries: {},
        outputSelection: {},
      },
    },
    constructorArgs: "0x",
  });
  assert.equal(queued.alreadyVerified, false);
  assert.equal(queued.guid, "7c4f7a54a8b60fa31fae2363aada7de3b3e000306aac3204");

  const v2 = await new BlockscoutClient({
    fetchImpl: async (input, init) => {
      const url = String(input);
      assert.match(url, /\/api\/v2\/smart-contracts\/.*\/verification\/via\/standard-input/);
      assert.ok(init && typeof init === "object" && "body" in init);
      const body = (init as RequestInit).body;
      assert.ok(body instanceof FormData);
      assert.equal(body.get("license_type"), "none");
      assert.equal(body.get("contract_name"), "PairFiToken");
      assert.equal(body.get("autodetect_constructor_args"), "false");
      assert.ok(body.get("files[0]"));
      return new Response(JSON.stringify({ message: "Smart-contract verification started" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  }).submitStandardInputV2({
    address: "0x7C4f7a54A8B60Fa31FAe2363aAda7DE3b3e00030",
    compilerVersion: "v0.8.26+commit.8a97fa7a",
    contractName: "src/tokens/PairFiToken.sol:PairFiToken",
    standardJson: {
      language: "Solidity",
      sources: { "src/tokens/PairFiToken.sol": { content: "contract PairFiToken {}" } },
      settings: {
        optimizer: { enabled: true, runs: 200 },
        evmVersion: "cancun",
        viaIR: false,
        metadata: { bytecodeHash: "ipfs", appendCBOR: true, useLiteralContent: false },
        remappings: [],
        libraries: {},
        outputSelection: { "*": { "": ["*"], "*": ["*"] } },
      },
    },
    constructorArgs: "0x00",
    licenseType: "none",
  });
  assert.equal(v2.alreadyVerified, false);

  const v2Already = await new BlockscoutClient({
    fetchImpl: async () =>
      new Response(JSON.stringify({ message: "Smart-contract already verified" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  }).submitStandardInputV2({
    address: "0x7C4f7a54A8B60Fa31FAe2363aAda7DE3b3e00030",
    compilerVersion: "v0.8.26+commit.8a97fa7a",
    contractName: "PairFiToken",
    standardJson: {
      language: "Solidity",
      sources: { "src/tokens/PairFiToken.sol": { content: "contract PairFiToken {}" } },
      settings: {
        optimizer: { enabled: true, runs: 200 },
        evmVersion: "cancun",
        viaIR: false,
        metadata: { bytecodeHash: "ipfs", appendCBOR: true, useLiteralContent: false },
        remappings: [],
        libraries: {},
        outputSelection: { "*": { "": ["*"], "*": ["*"] } },
      },
    },
    constructorArgs: "0x00",
    licenseType: "none",
  });
  assert.equal(v2Already.alreadyVerified, true);
}

function testNoPrivateKeyRequirement() {
  const files = [
    "lib/verification/workflow.ts",
    "lib/verification/blockscout.ts",
    "lib/verification/auto-job.ts",
    "indexer/handlers.ts",
    "scripts/verify-testnet-token.ts",
    "docs/testnet-contract-verification.md",
  ];
  for (const file of files) {
    const src = read(file);
    assert.doesNotMatch(src, /process\.env\.PRIVATE_KEY/);
    assert.doesNotMatch(src, /--private-key/);
    assert.doesNotMatch(src, /wallet client/i);
    assert.doesNotMatch(src, /sendTransaction/);
    assert.doesNotMatch(src, /writeContract/);
  }
}

function testSourceUsesCreateNotClone() {
  const factory = read("contracts/src/tokens/TokenFactory.sol");
  assert.match(factory, /token = address\(new PairFiToken\(/);
  assert.doesNotMatch(factory, /Clones/);
  assert.doesNotMatch(factory, /cloneDeterministic/);
  assert.doesNotMatch(factory, /create2/);
  const token = read("contracts/src/tokens/PairFiToken.sol");
  assert.match(token, /address public immutable creator/);
  assert.match(token, /address public immutable tokenFactory/);
}

function testChainGuard() {
  assert.doesNotThrow(() => assertTestnetChainId(46630));
  assert.throws(() => assertTestnetChainId(4663), /mainnet/);
  assert.throws(() => assertTestnetChainId(31337), /Expected Robinhood Chain Testnet/);
}

function testExistingRepoHasNoVerificationAutomation() {
  const pkg = read("package.json");
  assert.match(pkg, /verify:testnet-token/);
  const scripts = [
    "package.json",
    "contracts/script/Deploy.s.sol",
    "contracts/src/tokens/TokenFactory.sol",
    "indexer/index.ts",
    "indexer/handlers.ts",
  ];
  for (const file of scripts) {
    if (file === "package.json") continue;
    const src = read(file);
    assert.doesNotMatch(src, /forge verify-contract/);
    assert.doesNotMatch(src, /verifysourcecode/);
    assert.doesNotMatch(src, /process\.env\.PRIVATE_KEY/);
  }
}

function testTokenCreatedTriggersVerification() {
  const handlers = read("indexer/handlers.ts");
  const factoryFn = handlers.slice(handlers.indexOf("async function handleTokenFactory"));
  assert.match(factoryFn, /eventName !== "TokenCreated"/);
  assert.match(factoryFn, /upsertLaunchedToken/);
  assert.match(factoryFn, /notifyTokenCreatedForVerification\(token\)/);
  assert.ok(
    factoryFn.indexOf("upsertLaunchedToken") < factoryFn.indexOf("notifyTokenCreatedForVerification(token)"),
    "verification must run after token persistence",
  );
  assert.doesNotMatch(factoryFn.slice(0, factoryFn.indexOf("notifyTokenCreatedForVerification")), /await notifyTokenCreatedForVerification/);
}

async function testVerificationFailureDoesNotBreakIndexing() {
  let persisted = 0;
  const scheduler = createTokenVerificationScheduler({
    chainId: 46630,
    enabled: true,
    sleep: async () => {},
    maxAttempts: 1,
    verify: async () => {
      throw new Error("Blockscout unavailable");
    },
  });
  persisted += 1;
  scheduler.enqueue("0x7C4f7a54A8B60Fa31FAe2363aAda7DE3b3e00030");
  await scheduler.idle();
  assert.equal(persisted, 1);
  assert.equal(scheduler.completed.size, 1);
}

async function testAlreadyVerifiedIsIdempotent() {
  let submits = 0;
  const scheduler = createTokenVerificationScheduler({
    chainId: 46630,
    enabled: true,
    sleep: async () => {},
    verify: async () => {
      submits += 1;
      return { outcome: "ALREADY_VERIFIED", submitted: false };
    },
  });
  const first = scheduler.enqueue("0x7C4f7a54A8B60Fa31FAe2363aAda7DE3b3e00030");
  await scheduler.idle();
  const replay = scheduler.enqueue("0x7c4f7a54a8b60fa31fae2363aada7de3b3e00030");
  await scheduler.idle();
  assert.equal(first.accepted, true);
  assert.equal(replay.accepted, false);
  assert.equal(replay.reason, "already_done");
  assert.equal(submits, 1);
  assert.equal(scheduler.submissions.length, 0);
}

async function testReplayDoesNotDuplicateSubmissions() {
  let submits = 0;
  let inflightSeen = 0;
  const scheduler = createTokenVerificationScheduler({
    chainId: 46630,
    enabled: true,
    sleep: async () => {},
    verify: async () => {
      submits += 1;
      return { outcome: "VERIFIED", submitted: true };
    },
  });
  assert.equal(scheduler.enqueue("0x7C4f7a54A8B60Fa31FAe2363aAda7DE3b3e00030").accepted, true);
  const second = scheduler.enqueue("0x7C4f7a54A8B60Fa31FAe2363aAda7DE3b3e00030");
  if (second.reason === "inflight") inflightSeen += 1;
  await scheduler.idle();
  const third = scheduler.enqueue("0x7C4f7a54A8B60Fa31FAe2363aAda7DE3b3e00030");
  await scheduler.idle();
  assert.ok(inflightSeen === 1 || third.reason === "already_done");
  assert.equal(third.accepted, false);
  assert.equal(submits, 1);
  assert.equal(scheduler.submissions.length, 1);
}

async function testTransientBlockscoutFailureRetries() {
  let calls = 0;
  const scheduler = createTokenVerificationScheduler({
    chainId: 46630,
    enabled: true,
    sleep: async () => {},
    maxAttempts: 4,
    retryDelayMs: 1,
    verify: async () => {
      calls += 1;
      if (calls < 3) {
        throw new VerificationError("RATE_LIMITED", "try again", true);
      }
      return { outcome: "VERIFIED", submitted: true };
    },
  });
  scheduler.enqueue("0x7C4f7a54A8B60Fa31FAe2363aAda7DE3b3e00030");
  await scheduler.idle();
  assert.equal(calls, 3);
  assert.equal(scheduler.submissions.length, 1);
  assert.equal([...scheduler.attempts.values()][0], 3);
}

function testIndexingIndependentWhenVerifyThrowsSync() {
  const scheduler = createTokenVerificationScheduler({
    chainId: 46630,
    enabled: true,
    verify: () => {
      throw new Error("should be async");
    },
  });
  assert.doesNotThrow(() => scheduler.enqueue("0x7C4f7a54A8B60Fa31FAe2363aAda7DE3b3e00030"));
}

async function main() {
  testArchitectureDetection();
  testBuildInfoExtraction();
  testConstructorArgExtraction();
  testBytecodeMatching();
  testBlockscoutResponseHandling();
  await testAlreadyVerified();
  testNoPrivateKeyRequirement();
  testSourceUsesCreateNotClone();
  testChainGuard();
  testExistingRepoHasNoVerificationAutomation();
  testTokenCreatedTriggersVerification();
  testIndexingIndependentWhenVerifyThrowsSync();
  await testVerificationFailureDoesNotBreakIndexing();
  await testAlreadyVerifiedIsIdempotent();
  await testReplayDoesNotDuplicateSubmissions();
  await testTransientBlockscoutFailureRetries();
  console.log("validate:testnet-contract-verification ok");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
