import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeAbiParameters, createPublicClient, defineChain, getAddress, http } from "viem";
import type { Address, Hex, PublicClient } from "viem";
import { PairFiTokenAbi, TokenFactoryAbi } from "@/lib/abis";
import { architectureFromEvidence } from "./architecture";
import { BlockscoutClient, explorerAddressUrl } from "./blockscout";
import {
  assertNoLinkedLibraries,
  buildStandardJsonInput,
  contractNameForBlockscoutV2,
  contractNameForVerifier,
  extractBuildSettings,
  loadFoundryArtifact,
  pairFiTokenArtifactPath,
} from "./build-metadata";
import { extractConstructorArgsFromCreation, matchPairFiTokenBytecode } from "./bytecode";
import {
  ERC1967_BEACON_SLOT,
  ERC1967_IMPLEMENTATION_SLOT,
  KNOWN_PAIRFI_FACTORY,
  KNOWN_TOKEN_FACTORY,
  ROBINHOOD_MAINNET_CHAIN_ID,
  ROBINHOOD_TESTNET_CHAIN_ID,
  TESTNET_EXPLORER_ORIGIN,
  TESTNET_RPC_URL,
} from "./constants";
import { PAIRFI_TOKEN_CONSTRUCTOR_ABI, recoverConstructorArgs } from "./constructor-args";
import { isEmptyHex } from "./hex";
import { VerificationError, type ArchitectureReport, type VerificationOutcome } from "./types";

export type VerifyTokenOptions = {
  address: Address;
  root?: string;
  rpcUrl?: string;
  explorerOrigin?: string;
  submit?: boolean;
  fetchImpl?: typeof fetch;
  apiKey?: string;
  sleep?: (ms: number) => Promise<void>;
  pollAttempts?: number;
  pollMs?: number;
  client?: PublicClient;
};

export type VerifyTokenReport = {
  outcome: VerificationOutcome;
  address: Address;
  chainId: number;
  architecture: ArchitectureReport;
  isPairFiToken: boolean;
  tokenFactory: Address;
  creator: Address;
  name: string;
  symbol: string;
  decimals: number;
  totalSupply: bigint;
  recipient: Address;
  creationTx: Hex | null;
  explorerUrl: string;
  sourceVerified: boolean;
  fullyVerified: boolean;
  partiallyVerified: boolean;
  runtimeMatch: boolean;
  creationMatch: boolean | null;
  compiler: string;
  constructorArgs: Hex;
  submitted: boolean;
  blockscout: unknown;
  errorCode?: string;
  errorMessage?: string;
};

export function robinhoodTestnetChain(rpcUrl: string) {
  return defineChain({
    id: ROBINHOOD_TESTNET_CHAIN_ID,
    name: "Robinhood Chain Testnet",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
    blockExplorers: { default: { name: "Blockscout", url: TESTNET_EXPLORER_ORIGIN } },
    testnet: true,
  });
}

export function assertTestnetChainId(chainId: number): void {
  if (chainId === ROBINHOOD_MAINNET_CHAIN_ID) {
    throw new Error("Refusing Robinhood Chain mainnet (4663). Verification tooling is testnet 46630 only.");
  }
  if (chainId !== ROBINHOOD_TESTNET_CHAIN_ID) {
    throw new Error(`Refusing chain ${chainId}. Expected Robinhood Chain Testnet ${ROBINHOOD_TESTNET_CHAIN_ID}.`);
  }
}

function loadDeploymentTokenFactory(root: string): Address {
  const file = join(root, "contracts", "deployments", "46630.json");
  if (!existsSync(file)) return KNOWN_TOKEN_FACTORY;
  const parsed = JSON.parse(readFileSync(file, "utf8")) as { tokenFactory?: string; factory?: string };
  return getAddress(parsed.tokenFactory || KNOWN_TOKEN_FACTORY);
}

function recipientFromCreation(localCreation: Hex, onChainCreation: Hex | null): Address | null {
  if (!onChainCreation) return null;
  const encoded = extractConstructorArgsFromCreation(localCreation, onChainCreation);
  if (!encoded || encoded === "0x") return null;
  const decoded = decodeAbiParameters(PAIRFI_TOKEN_CONSTRUCTOR_ABI, encoded);
  return getAddress(decoded[4]);
}

export async function verifyTestnetPairFiToken(opts: VerifyTokenOptions): Promise<VerifyTokenReport> {
  const root = opts.root ?? process.cwd();
  const rpcUrl = opts.rpcUrl ?? TESTNET_RPC_URL;
  const explorerOrigin = opts.explorerOrigin ?? TESTNET_EXPLORER_ORIGIN;
  const address = getAddress(opts.address);
  const submit = opts.submit !== false;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));

  const configured = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? ROBINHOOD_TESTNET_CHAIN_ID);
  assertTestnetChainId(configured);

  const client =
    opts.client ??
    createPublicClient({
      chain: robinhoodTestnetChain(rpcUrl),
      transport: http(rpcUrl),
    });
  const chainId = await client.getChainId();
  assertTestnetChainId(chainId);

  const artifactPath = pairFiTokenArtifactPath(join(root, "contracts"));
  if (!existsSync(artifactPath)) {
    throw new Error(`Missing Foundry artifact at ${artifactPath}. Run: cd contracts && forge build`);
  }
  const artifact = loadFoundryArtifact(artifactPath);
  assertNoLinkedLibraries(artifact);
  const build = extractBuildSettings(artifact);
  const standardJson = buildStandardJsonInput(join(root, "contracts"), artifact);

  const code = await client.getBytecode({ address });
  if (!code || isEmptyHex(code)) {
    throw new VerificationError("BYTECODE_MISMATCH", `No contract code at ${address} on chain ${chainId}`);
  }

  const [name, symbol, decimals, totalSupply, creator, tokenFactory, implSlot, beaconSlot] = await Promise.all([
    client.readContract({ address, abi: PairFiTokenAbi, functionName: "name" }),
    client.readContract({ address, abi: PairFiTokenAbi, functionName: "symbol" }),
    client.readContract({ address, abi: PairFiTokenAbi, functionName: "decimals" }),
    client.readContract({ address, abi: PairFiTokenAbi, functionName: "totalSupply" }),
    client.readContract({ address, abi: PairFiTokenAbi, functionName: "creator" }),
    client.readContract({ address, abi: PairFiTokenAbi, functionName: "tokenFactory" }),
    client.getStorageAt({ address, slot: ERC1967_IMPLEMENTATION_SLOT }),
    client.getStorageAt({ address, slot: ERC1967_BEACON_SLOT }),
  ]);

  const expectedFactory = loadDeploymentTokenFactory(root);
  const factory = getAddress(tokenFactory as Address);
  const isPairFiToken = await client
    .readContract({
      address: factory,
      abi: TokenFactoryAbi,
      functionName: "isPairFiToken",
      args: [address],
    })
    .catch(() => false);

  const explorer = new BlockscoutClient({
    fetchImpl: opts.fetchImpl,
    apiKey: opts.apiKey,
    apiBase: `${explorerOrigin.replace(/\/$/, "")}/api`,
    v2Base: `${explorerOrigin.replace(/\/$/, "")}/api/v2`,
  });
  const explorerState = await explorer.readContractState(address);

  const architecture = architectureFromEvidence({
    runtimeBytecode: code,
    creationInternalType: explorerState.creationType,
    implementationSlot: implSlot,
    beaconSlot,
  });
  if (architecture.proxyOrClone) {
    throw new VerificationError(
      "UNSUPPORTED_PROXY",
      `DEXOMO tokens are expected to be direct CREATE deployments; explorer/runtime looks like ${architecture.type}`,
    );
  }

  const recipient =
    recipientFromCreation(build.creationBytecode, explorerState.creationBytecode) ?? KNOWN_PAIRFI_FACTORY;

  const ctor = recoverConstructorArgs({
    localCreationBytecode: build.creationBytecode,
    onChainCreationBytecode: explorerState.creationBytecode,
    name: name as string,
    symbol: symbol as string,
    totalSupply: totalSupply as bigint,
    creator: getAddress(creator as Address),
    recipient,
  });

  const match = matchPairFiTokenBytecode({
    localRuntime: build.runtimeBytecode,
    onChainRuntime: explorerState.deployedBytecode ?? code,
    localCreation: build.creationBytecode,
    onChainCreation: explorerState.creationBytecode,
    constructorArgs: ctor.encoded,
    immutableReferences: build.immutableReferences,
  });

  if (!match.runtimeMatch) {
    throw new VerificationError(
      "BYTECODE_MISMATCH",
      "Local PairFiToken runtime bytecode does not match the on-chain contract after filling immutables",
    );
  }
  if (match.creationMatch === false) {
    throw new VerificationError(
      "CONSTRUCTOR_ARGS_MISMATCH",
      "Local PairFiToken creation bytecode + constructor args do not match explorer creation bytecode",
    );
  }

  const report: VerifyTokenReport = {
    outcome: explorerState.sourceVerified ? "ALREADY_VERIFIED" : "FAILED",
    address,
    chainId,
    architecture,
    isPairFiToken: Boolean(isPairFiToken),
    tokenFactory: factory,
    creator: getAddress(creator as Address),
    name: name as string,
    symbol: symbol as string,
    decimals: Number(decimals),
    totalSupply: totalSupply as bigint,
    recipient,
    creationTx: explorerState.creationTx,
    explorerUrl: explorerAddressUrl(explorerOrigin, address),
    sourceVerified: explorerState.sourceVerified,
    fullyVerified: explorerState.fullyVerified,
    partiallyVerified: explorerState.partiallyVerified,
    runtimeMatch: match.runtimeMatch,
    creationMatch: match.creationMatch,
    compiler: build.blockscoutCompilerVersion,
    constructorArgs: ctor.encoded,
    submitted: false,
    blockscout: explorerState,
  };

  if (factory.toLowerCase() !== expectedFactory.toLowerCase()) {
    throw new VerificationError(
      "BYTECODE_MISMATCH",
      `tokenFactory() ${factory} does not match 46630 TokenFactory ${expectedFactory}`,
    );
  }

  if (explorerState.sourceVerified) {
    report.outcome = "ALREADY_VERIFIED";
    return report;
  }

  if (!submit) {
    report.outcome = "FAILED";
    report.errorCode = "UNKNOWN_FAILURE";
    report.errorMessage = "Dry run: bytecode matched but verification was not submitted";
    return report;
  }

  const submitted = await explorer.submitStandardInputV2({
    address,
    compilerVersion: build.blockscoutCompilerVersion,
    contractName: contractNameForBlockscoutV2(build),
    standardJson,
    constructorArgs: ctor.encoded,
    licenseType: "none",
  });
  report.submitted = true;
  report.blockscout = submitted.raw;

  if (submitted.alreadyVerified) {
    report.outcome = "ALREADY_VERIFIED";
    report.sourceVerified = true;
    return report;
  }

  const attempts = opts.pollAttempts ?? 30;
  const delay = opts.pollMs ?? 4000;
  for (let i = 0; i < attempts; i++) {
    const confirmed = await explorer.readContractState(address);
    if (confirmed.sourceVerified) {
      report.outcome = "VERIFIED";
      report.sourceVerified = true;
      report.fullyVerified = confirmed.fullyVerified;
      report.partiallyVerified = confirmed.partiallyVerified;
      report.blockscout = { v2: submitted.raw, explorer: confirmed };
      return report;
    }
    if (i + 1 < attempts) await sleep(delay);
  }

  // Instance API is pollable via GUID and is kept as a diagnostic fallback.
  const fallback = await explorer.submitStandardJson({
    address,
    compilerVersion: build.blockscoutCompilerVersion,
    contractName: contractNameForVerifier(build),
    standardJson,
    constructorArgs: ctor.encoded,
    licenseType: "1",
  });
  report.blockscout = { v2: submitted.raw, instance: fallback.raw };
  if (fallback.alreadyVerified) {
    report.outcome = "ALREADY_VERIFIED";
    report.sourceVerified = true;
    return report;
  }
  if (fallback.guid) {
    for (let i = 0; i < attempts; i++) {
      const status = await explorer.checkStatus(fallback.guid);
      const confirmed = await explorer.readContractState(address);
      if (confirmed.sourceVerified) {
        report.outcome = status.outcome === "ALREADY_VERIFIED" ? "ALREADY_VERIFIED" : "VERIFIED";
        report.sourceVerified = true;
        report.fullyVerified = confirmed.fullyVerified;
        report.partiallyVerified = confirmed.partiallyVerified;
        report.blockscout = { guid: fallback.guid, status: status.text, explorer: confirmed };
        return report;
      }
      if (status.outcome === "PENDING") {
        await sleep(delay);
        continue;
      }
      if (status.outcome === "VERIFIED" || status.outcome === "ALREADY_VERIFIED") {
        report.outcome = status.outcome === "ALREADY_VERIFIED" ? "ALREADY_VERIFIED" : "VERIFIED";
        report.sourceVerified = true;
        report.blockscout = { guid: fallback.guid, status: status.text };
        return report;
      }
      throw new VerificationError(
        status.code ?? "UNKNOWN_FAILURE",
        `Blockscout verification failed after local runtime/creation bytecode match: ${status.text}`,
        status.retryable ?? false,
      );
    }
  }

  const last = await explorer.readContractState(address);
  if (last.sourceVerified) {
    report.outcome = "VERIFIED";
    report.sourceVerified = true;
    report.fullyVerified = last.fullyVerified;
    report.partiallyVerified = last.partiallyVerified;
    return report;
  }
  throw new VerificationError(
    "UNKNOWN_FAILURE",
    "Blockscout accepted standard-json verification but the contract is still unverified after polling",
    true,
  );
}
