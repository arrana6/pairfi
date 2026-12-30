"use client";

import { useEffect, useState } from "react";
import { erc20Abi, formatUnits, parseUnits, type Address } from "viem";
import { usePublicClient, useReadContract } from "wagmi";
import {
  AssetRegistryAbi,
  OracleAdapterAbi,
  PairFiFactoryAbi,
  PairRegistryAbi,
  ProtocolAccessManagerAbi,
  TokenFactoryAbi,
} from "@/lib/abis";
import { addresses, ZERO_ADDRESS } from "@/lib/chain/addresses";
import { activeChain } from "@/lib/chain/config";
import { useTransactionWallet } from "@/hooks/use-transaction-wallet";
import {
  planSecondaryPairCreation,
  type CreationContracts,
  type SecondaryCreationPlan,
} from "@/lib/agents/live/builder/creation-plan";
import type { AssetStatusName, ChainSnapshot, MarketStatusName, PreviewState } from "@/lib/agents/live/builder/preflight";

const MARKET: MarketStatusName[] = ["NONE", "CREATED", "ACTIVE_CURVE", "GRADUATING", "GRADUATED", "PAUSED", "DEPRECATED"];
const ASSET: AssetStatusName[] = ["NONE", "PENDING", "ACTIVE", "PAUSED", "DEPRECATED"];
const ZERO_BYTES32 = `0x${"0".repeat(64)}`;

type ReadLike = {
  data?: unknown;
  isSuccess: boolean;
  isError: boolean;
  isPlaceholderData?: boolean;
};

export function useSecondaryPairCreation(input: {
  tokenAddress: string;
  quoteAddress: string | null;
  seedOverride: string | null;
  indexedToken: boolean | null;
}) {
  const { address, chainId, isConnected, switchChain } = useTransactionWallet();
  const publicClient = usePublicClient({ chainId: activeChain.id });
  const base = input.tokenAddress as Address;
  const quote = input.quoteAddress ? (input.quoteAddress as Address) : undefined;
  const caller = isConnected ? address : undefined;
  const contractsConfigured = addresses.factory !== ZERO_ADDRESS;

  const decimalsRead = useReadContract({
    chainId: activeChain.id,
    address: base,
    abi: erc20Abi,
    functionName: "decimals",
  });
  const supplyRead = useReadContract({
    chainId: activeChain.id,
    address: base,
    abi: erc20Abi,
    functionName: "totalSupply",
  });
  const minSeedRead = useReadContract({
    chainId: activeChain.id,
    address: addresses.factory,
    abi: PairFiFactoryAbi,
    functionName: "minSecondarySeedAmount",
    args: [base],
    query: { enabled: contractsConfigured },
  });
  const seedBpsRead = useReadContract({
    chainId: activeChain.id,
    address: addresses.factory,
    abi: PairFiFactoryAbi,
    functionName: "secondaryMinSeedBps",
    query: { enabled: contractsConfigured },
  });
  const graduationRequiredRead = useReadContract({
    chainId: activeChain.id,
    address: addresses.factory,
    abi: PairFiFactoryAbi,
    functionName: "secondaryRequiresPrimaryGraduation",
    query: { enabled: contractsConfigured },
  });
  const graduationFloorRead = useReadContract({
    chainId: activeChain.id,
    address: addresses.factory,
    abi: PairFiFactoryAbi,
    functionName: "secondaryMinGraduationUsd",
    query: { enabled: contractsConfigured },
  });

  const decimals = typeof decimalsRead.data === "number" ? decimalsRead.data : null;
  const minSeed = typeof minSeedRead.data === "bigint" ? minSeedRead.data : null;
  const seedText =
    input.seedOverride !== null
      ? input.seedOverride
      : minSeed != null && decimals != null
        ? formatUnits(minSeed, decimals)
        : "";
  let seedRaw: bigint | null = null;
  if (seedText.trim() && decimals != null) {
    try {
      seedRaw = parseUnits(seedText, decimals);
    } catch {
      seedRaw = null;
    }
  }

  const feeRead = useReadContract({
    chainId: activeChain.id,
    address: addresses.factory,
    abi: PairFiFactoryAbi,
    functionName: "quoteSecondaryActivationFee",
    args: quote ? [quote] : undefined,
    query: { enabled: Boolean(quote) && contractsConfigured },
  });
  const previewEnabled = Boolean(quote) && seedRaw != null && minSeed != null && seedRaw >= minSeed;
  const previewRead = useReadContract({
    chainId: activeChain.id,
    address: addresses.factory,
    abi: PairFiFactoryAbi,
    functionName: "previewCurveForSupply",
    args: quote && seedRaw != null ? [base, quote, seedRaw] : undefined,
    query: { enabled: previewEnabled && contractsConfigured },
  });
  const baseBalanceRead = useReadContract({
    chainId: activeChain.id,
    address: base,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: caller ? [caller] : undefined,
    query: { enabled: Boolean(caller) },
  });
  const feeBalanceRead = useReadContract({
    chainId: activeChain.id,
    address: quote,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: caller ? [caller] : undefined,
    query: { enabled: Boolean(caller && quote) },
  });
  const baseAllowanceRead = useReadContract({
    chainId: activeChain.id,
    address: base,
    abi: erc20Abi,
    functionName: "allowance",
    args: caller ? [caller, addresses.factory] : undefined,
    query: { enabled: Boolean(caller) && contractsConfigured },
  });
  const feeAllowanceRead = useReadContract({
    chainId: activeChain.id,
    address: quote,
    abi: erc20Abi,
    functionName: "allowance",
    args: caller ? [caller, addresses.factory] : undefined,
    query: { enabled: Boolean(caller && quote) && contractsConfigured },
  });
  const creatorRead = useReadContract({
    chainId: activeChain.id,
    address: addresses.tokenFactory,
    abi: TokenFactoryAbi,
    functionName: "creatorOf",
    args: [base],
    query: { enabled: addresses.tokenFactory !== ZERO_ADDRESS },
  });
  const primaryIdRead = useReadContract({
    chainId: activeChain.id,
    address: addresses.pairRegistry,
    abi: PairRegistryAbi,
    functionName: "primaryPairOf",
    args: [base],
    query: { enabled: addresses.pairRegistry !== ZERO_ADDRESS },
  });
  const primaryId = typeof primaryIdRead.data === "string" ? primaryIdRead.data : null;
  const primaryExists = primaryId != null && !isZeroBytes(primaryId);
  const primaryPairRead = useReadContract({
    chainId: activeChain.id,
    address: addresses.pairRegistry,
    abi: PairRegistryAbi,
    functionName: "getPair",
    args: primaryExists ? [primaryId as `0x${string}`] : undefined,
    query: { enabled: primaryExists },
  });
  const duplicateRead = useReadContract({
    chainId: activeChain.id,
    address: addresses.pairRegistry,
    abi: PairRegistryAbi,
    functionName: "pairIdFor",
    args: quote ? [base, quote] : undefined,
    query: { enabled: Boolean(quote) && addresses.pairRegistry !== ZERO_ADDRESS },
  });
  const assetRead = useReadContract({
    chainId: activeChain.id,
    address: addresses.assetRegistry,
    abi: AssetRegistryAbi,
    functionName: "getAsset",
    args: quote ? [quote] : undefined,
    query: { enabled: Boolean(quote) && addresses.assetRegistry !== ZERO_ADDRESS },
  });
  const oracleRead = useReadContract({
    chainId: activeChain.id,
    address: addresses.oracleAdapter,
    abi: OracleAdapterAbi,
    functionName: "isHealthy",
    args: quote ? [quote] : undefined,
    query: { enabled: Boolean(quote) && addresses.oracleAdapter !== ZERO_ADDRESS },
  });
  const assetManagerRoleRead = useReadContract({
    chainId: activeChain.id,
    address: addresses.accessManager,
    abi: ProtocolAccessManagerAbi,
    functionName: "ASSET_MANAGER_ROLE",
    query: { enabled: Boolean(caller) && addresses.accessManager !== ZERO_ADDRESS },
  });
  const adminRoleRead = useReadContract({
    chainId: activeChain.id,
    address: addresses.accessManager,
    abi: ProtocolAccessManagerAbi,
    functionName: "DEFAULT_ADMIN_ROLE",
    query: { enabled: Boolean(caller) && addresses.accessManager !== ZERO_ADDRESS },
  });
  const assetManagerRead = useReadContract({
    chainId: activeChain.id,
    address: addresses.accessManager,
    abi: ProtocolAccessManagerAbi,
    functionName: "hasRole",
    args: caller && assetManagerRoleRead.data ? [assetManagerRoleRead.data, caller] : undefined,
    query: { enabled: Boolean(caller && assetManagerRoleRead.data) },
  });
  const superAdminRead = useReadContract({
    chainId: activeChain.id,
    address: addresses.accessManager,
    abi: ProtocolAccessManagerAbi,
    functionName: "hasRole",
    args: caller && adminRoleRead.data ? [adminRoleRead.data, caller] : undefined,
    query: { enabled: Boolean(caller && adminRoleRead.data) },
  });

  const feeQuoteStale = isStale(feeRead);
  const previewTarget = uintString(previewRead.data);
  const preview = !previewEnabled && !feeQuoteStale ? "unread" : previewState(previewRead, feeQuoteStale, previewTarget);
  const activationFee = feeQuoteStale || !feeRead.isSuccess || typeof feeRead.data !== "bigint" ? null : feeRead.data.toString();
  const onPairFiChain = Boolean(isConnected && chainId === activeChain.id);
  const simulationKey =
    onPairFiChain && caller && quote && seedRaw != null && activationFee != null && preview === "ready" && contractsConfigured
      ? `${quote.toLowerCase()}:${seedRaw.toString()}:${caller.toLowerCase()}:${activationFee}`
      : "";
  const [simulation, setSimulation] = useState<{ key: string; prepared: boolean; error: string | null } | null>(null);

  useEffect(() => {
    if (!simulationKey || !publicClient || !caller || !quote || seedRaw == null) return;
    let cancel = false;
    publicClient
      .simulateContract({
        address: addresses.factory,
        abi: PairFiFactoryAbi,
        functionName: "launchSecondaryPair",
        args: [{ baseToken: base, quoteAsset: quote, seedAmount: seedRaw }],
        account: caller,
      })
      .then(() => {
        if (!cancel) setSimulation({ key: simulationKey, prepared: true, error: null });
      })
      .catch((err: unknown) => {
        if (!cancel) setSimulation({ key: simulationKey, prepared: false, error: shortError(err) });
      });
    return () => {
      cancel = true;
    };
  }, [simulationKey, publicClient, caller, quote, seedRaw, base]);

  const creatorAddress = creatorRead.isSuccess && typeof creatorRead.data === "string" ? creatorRead.data.toLowerCase() : null;
  const pairFiNative = creatorAddress == null ? null : creatorAddress !== ZERO_ADDRESS;
  const primary = primarySnapshot(primaryIdRead, primaryPairRead);
  const contracts: CreationContracts = {
    factory: addresses.factory,
    pairRegistry: addresses.pairRegistry,
    assetRegistry: addresses.assetRegistry,
    tokenFactory: addresses.tokenFactory,
    oracleAdapter: addresses.oracleAdapter,
    baseToken: input.tokenAddress,
    quoteAsset: input.quoteAddress,
  };
  const snapshot: ChainSnapshot = {
    chainId: isConnected ? (chainId ?? null) : null,
    expectedChainId: activeChain.id,
    baseToken: input.tokenAddress.toLowerCase(),
    quoteAsset: (input.quoteAddress ?? "").toLowerCase(),
    caller: caller?.toLowerCase() ?? null,
    pairFiNative,
    indexedToken: input.indexedToken,
    creator: pairFiNative ? creatorAddress : null,
    primaryRead: primary.read,
    primaryPairId: primary.pairId,
    primaryStatus: primary.status,
    primaryGraduationRequired: typeof graduationRequiredRead.data === "boolean" ? graduationRequiredRead.data : null,
    quoteStatus: assetRead.isSuccess ? namedStatus(assetRead.data, "status", ASSET) : null,
    quoteOracleHealthy: typeof oracleRead.data === "boolean" ? oracleRead.data : null,
    duplicatePair: duplicateRead.isSuccess && typeof duplicateRead.data === "string" ? !isZeroBytes(duplicateRead.data) : null,
    callerIsCreator: creatorAddress != null && caller ? creatorAddress === caller.toLowerCase() : null,
    callerIsAssetManager: typeof assetManagerRead.data === "boolean" ? assetManagerRead.data : null,
    callerIsSuperAdmin: typeof superAdminRead.data === "boolean" ? superAdminRead.data : null,
    totalSupply: typeof supplyRead.data === "bigint" ? supplyRead.data.toString() : null,
    minSeed: minSeed?.toString() ?? null,
    seedBps: typeof seedBpsRead.data === "number" || typeof seedBpsRead.data === "bigint" ? Number(seedBpsRead.data) : null,
    tokenBalance: typeof baseBalanceRead.data === "bigint" ? baseBalanceRead.data.toString() : null,
    activationFee,
    feeBalance: typeof feeBalanceRead.data === "bigint" ? feeBalanceRead.data.toString() : null,
    secondaryGraduationTarget: preview === "ready" ? previewTarget : null,
    simulationPrepared: simulation && simulation.key === simulationKey ? simulation.prepared : null,
    simulationError: simulation && simulation.key === simulationKey ? simulation.error : null,
    agentSignerRequested: false,
    previewState: preview,
    previewQuote: preview === "ready" && quote ? quote.toLowerCase() : null,
    previewSeed: preview === "ready" && seedRaw != null ? seedRaw.toString() : null,
    chosenSeed: seedRaw?.toString() ?? null,
  };
  const plan: SecondaryCreationPlan = planSecondaryPairCreation({
    snapshot,
    contracts,
    baseAllowance: typeof baseAllowanceRead.data === "bigint" ? baseAllowanceRead.data.toString() : null,
    feeAllowance: typeof feeAllowanceRead.data === "bigint" ? feeAllowanceRead.data.toString() : null,
  });

  return {
    seedText,
    decimals,
    minSeed,
    seedBps: snapshot.seedBps,
    graduationFloor: typeof graduationFloorRead.data === "bigint" ? graduationFloorRead.data : null,
    activationFee: activationFee == null ? null : BigInt(activationFee),
    previewTarget: preview === "ready" && previewTarget ? BigInt(previewTarget) : null,
    plan,
    switchChain,
  };
}

function previewState(preview: ReadLike, feeStale: boolean, target: string | null): PreviewState {
  if (feeStale || isStale(preview)) return "stale";
  if (preview.isError) return "failed";
  if (preview.isSuccess && target != null) return "ready";
  return "unread";
}

function isStale(read: ReadLike): boolean {
  return read.isPlaceholderData === true;
}

function primarySnapshot(idRead: ReadLike, pairRead: ReadLike): {
  read: "ok" | "unread";
  pairId: string | null;
  status: MarketStatusName | null;
} {
  if (!idRead.isSuccess || typeof idRead.data !== "string") return { read: "unread", pairId: null, status: null };
  if (isZeroBytes(idRead.data)) return { read: "ok", pairId: null, status: "NONE" };
  const status = pairRead.isSuccess ? namedStatus(pairRead.data, "status", MARKET) : null;
  if (!status) return { read: "unread", pairId: null, status: null };
  return { read: "ok", pairId: idRead.data.toLowerCase(), status };
}

function namedStatus<T extends string>(value: unknown, key: string, names: readonly T[]): T | null {
  if (!value || typeof value !== "object" || !(key in value)) return null;
  const raw = (value as Record<string, unknown>)[key];
  const index = typeof raw === "bigint" ? Number(raw) : typeof raw === "number" ? raw : null;
  if (index == null || !Number.isInteger(index) || index < 0 || index >= names.length) return null;
  return names[index];
}

function uintString(value: unknown): string | null {
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value) && typeof value[0] === "bigint") return value[0].toString();
  if (value && typeof value === "object" && "graduationTarget" in value) {
    const target = (value as { graduationTarget: unknown }).graduationTarget;
    if (typeof target === "bigint") return target.toString();
  }
  return null;
}

function isZeroBytes(value: string): boolean {
  return value.toLowerCase() === ZERO_BYTES32;
}

function shortError(err: unknown): string {
  if (err && typeof err === "object" && "shortMessage" in err && typeof (err as { shortMessage: unknown }).shortMessage === "string") {
    return (err as { shortMessage: string }).shortMessage.slice(0, 180);
  }
  if (err instanceof Error) return err.message.slice(0, 180);
  return "Transaction simulation did not prepare.";
}
