import { erc20Abi, zeroAddress, type Address } from "viem";
import {
  AssetRegistryAbi,
  OracleAdapterAbi,
  PairFiFactoryAbi,
  PairRegistryAbi,
  ProtocolAccessManagerAbi,
  TokenFactoryAbi,
} from "@/lib/abis";
import { addresses, ZERO_ADDRESS } from "@/lib/chain/addresses";
import { appPublicClient } from "@/lib/chain/public-client.server";
import type { AssetStatusName, ChainSnapshot, MarketStatusName } from "@/lib/agents/live/builder/preflight";

const MARKET: MarketStatusName[] = ["NONE", "CREATED", "ACTIVE_CURVE", "GRADUATING", "GRADUATED", "PAUSED", "DEPRECATED"];
const ASSET: AssetStatusName[] = ["NONE", "PENDING", "ACTIVE", "PAUSED", "DEPRECATED"];
const ASSET_TYPES = ["CRYPTO", "STABLECOIN", "STOCK_TOKEN", "ETF", "COMMODITY", "RWA", "FAN_TOKEN", "OTHER"];
const ZERO_BYTES32 = `0x${"0".repeat(64)}`;

export type ChainRead = {
  snapshot: ChainSnapshot;
  baseSymbol: string | null;
  quoteSymbol: string | null;
  assetType: string | null;
  creator: string | null;
};

/** Read-only eth_call snapshot. This function does not submit launchSecondaryPair. */
export async function readChainSnapshot(input: {
  baseToken: string;
  quoteAsset: string;
  caller: string | null;
  expectedChainId: number;
}): Promise<ChainRead> {
  const base = input.baseToken.toLowerCase() as Address;
  const quote = input.quoteAsset.toLowerCase() as Address;
  const caller = input.caller?.toLowerCase() as Address | undefined;
  const snapshot = emptySnapshot(input.expectedChainId, base, quote, caller ?? null);
  if (!protocolConfigured()) return { snapshot, baseSymbol: null, quoteSymbol: null, assetType: null, creator: null };

  const client = appPublicClient();
  const chainId = await attempt(() => client.getChainId());
  snapshot.chainId = chainId;

  const [creatorOf, primaryId, duplicateId, asset, healthy, supply, minSeed, seedBps, graduationRequired, activationFee, tokenSymbol] =
    await Promise.all([
      attempt(() => readAddress(client, addresses.tokenFactory, TokenFactoryAbi, "creatorOf", [base])),
      attempt(() => readBytes32(client, addresses.pairRegistry, PairRegistryAbi, "primaryPairOf", [base])),
      attempt(() => readBytes32(client, addresses.pairRegistry, PairRegistryAbi, "pairIdFor", [base, quote])),
      attempt(() => client.readContract({ address: addresses.assetRegistry, abi: AssetRegistryAbi, functionName: "getAsset", args: [quote] })),
      attempt(() => client.readContract({ address: addresses.oracleAdapter, abi: OracleAdapterAbi, functionName: "isHealthy", args: [quote] })),
      attempt(() => client.readContract({ address: base, abi: erc20Abi, functionName: "totalSupply" })),
      attempt(() => client.readContract({ address: addresses.factory, abi: PairFiFactoryAbi, functionName: "minSecondarySeedAmount", args: [base] })),
      attempt(() => client.readContract({ address: addresses.factory, abi: PairFiFactoryAbi, functionName: "secondaryMinSeedBps" })),
      attempt(() => client.readContract({ address: addresses.factory, abi: PairFiFactoryAbi, functionName: "secondaryRequiresPrimaryGraduation" })),
      attempt(() => client.readContract({ address: addresses.factory, abi: PairFiFactoryAbi, functionName: "quoteSecondaryActivationFee", args: [quote] })),
      attempt(() => client.readContract({ address: base, abi: erc20Abi, functionName: "symbol" })),
    ]);

  if (creatorOf != null) {
    const creator = creatorOf.toLowerCase();
    snapshot.pairFiNative = creator !== zeroAddress;
    snapshot.creator = snapshot.pairFiNative ? creator : null;
    snapshot.callerIsCreator = caller ? creator === caller : null;
  }
  if (primaryId != null) {
    if (isZeroBytes(primaryId)) {
      snapshot.primaryRead = "ok";
      snapshot.primaryPairId = null;
      snapshot.primaryStatus = "NONE";
    } else {
      const pair = await attempt(() => client.readContract({ address: addresses.pairRegistry, abi: PairRegistryAbi, functionName: "getPair", args: [primaryId as Address] }));
      const status = pair == null ? null : marketStatus(pair);
      if (status == null) snapshot.primaryRead = "unread";
      else {
        snapshot.primaryRead = "ok";
        snapshot.primaryPairId = primaryId.toLowerCase();
        snapshot.primaryStatus = status;
      }
    }
  }
  if (duplicateId != null) snapshot.duplicatePair = !isZeroBytes(duplicateId);
  const assetView = asset == null ? null : readAsset(asset);
  if (assetView) {
    snapshot.quoteStatus = assetView.status;
  }
  if (typeof healthy === "boolean") snapshot.quoteOracleHealthy = healthy;
  if (typeof supply === "bigint") snapshot.totalSupply = supply.toString();
  if (typeof minSeed === "bigint") snapshot.minSeed = minSeed.toString();
  if (typeof seedBps === "number" || typeof seedBps === "bigint") snapshot.seedBps = Number(seedBps);
  if (typeof graduationRequired === "boolean") snapshot.primaryGraduationRequired = graduationRequired;
  if (typeof activationFee === "bigint") snapshot.activationFee = activationFee.toString();

  if (caller && snapshot.minSeed != null) {
    const [tokenBalance, feeBalance] = await Promise.all([
      attempt(() => client.readContract({ address: base, abi: erc20Abi, functionName: "balanceOf", args: [caller] })),
      attempt(() => client.readContract({ address: quote, abi: erc20Abi, functionName: "balanceOf", args: [caller] })),
    ]);
    if (typeof tokenBalance === "bigint") snapshot.tokenBalance = tokenBalance.toString();
    if (typeof feeBalance === "bigint") snapshot.feeBalance = feeBalance.toString();
  }

  if (caller && addresses.accessManager !== ZERO_ADDRESS) {
    const [assetManagerRole, adminRole] = await Promise.all([
      attempt(() => client.readContract({ address: addresses.accessManager, abi: ProtocolAccessManagerAbi, functionName: "ASSET_MANAGER_ROLE" })),
      attempt(() => client.readContract({ address: addresses.accessManager, abi: ProtocolAccessManagerAbi, functionName: "DEFAULT_ADMIN_ROLE" })),
    ]);
    const [assetManager, superAdmin] = await Promise.all([
      assetManagerRole == null
        ? Promise.resolve(null)
        : attempt(() => client.readContract({ address: addresses.accessManager, abi: ProtocolAccessManagerAbi, functionName: "hasRole", args: [assetManagerRole as `0x${string}`, caller] })),
      adminRole == null
        ? Promise.resolve(null)
        : attempt(() => client.readContract({ address: addresses.accessManager, abi: ProtocolAccessManagerAbi, functionName: "hasRole", args: [adminRole as `0x${string}`, caller] })),
    ]);
    if (typeof assetManager === "boolean") snapshot.callerIsAssetManager = assetManager;
    if (typeof superAdmin === "boolean") snapshot.callerIsSuperAdmin = superAdmin;
  }

  if (typeof minSeed === "bigint") {
    const preview = await attempt(() =>
      client.readContract({
        address: addresses.factory,
        abi: PairFiFactoryAbi,
        functionName: "previewCurveForSupply",
        args: [base, quote, minSeed],
      }),
    );
    const target = firstUint(preview);
    if (target != null) snapshot.secondaryGraduationTarget = target.toString();
  }

  if (typeof minSeed === "bigint" && caller) {
    try {
      await client.simulateContract({
        address: addresses.factory,
        abi: PairFiFactoryAbi,
        functionName: "launchSecondaryPair",
        args: [{ baseToken: base, quoteAsset: quote, seedAmount: minSeed }],
        account: caller,
      });
      snapshot.simulationPrepared = true;
    } catch (err) {
      snapshot.simulationPrepared = false;
      snapshot.simulationError = shortError(err);
    }
  }

  return {
    snapshot,
    baseSymbol: typeof tokenSymbol === "string" ? tokenSymbol : null,
    quoteSymbol: assetView?.symbol ?? null,
    assetType: assetView?.assetType ?? null,
    creator: snapshot.creator,
  };
}

function emptySnapshot(expectedChainId: number, baseToken: string, quoteAsset: string, caller: string | null): ChainSnapshot {
  return {
    chainId: null,
    expectedChainId,
    baseToken,
    quoteAsset,
    caller,
    pairFiNative: null,
    indexedToken: null,
    creator: null,
    primaryRead: "unread",
    primaryPairId: null,
    primaryStatus: null,
    primaryGraduationRequired: null,
    quoteStatus: null,
    quoteOracleHealthy: null,
    duplicatePair: null,
    callerIsCreator: null,
    callerIsAssetManager: null,
    callerIsSuperAdmin: null,
    totalSupply: null,
    minSeed: null,
    seedBps: null,
    tokenBalance: null,
    activationFee: null,
    feeBalance: null,
    secondaryGraduationTarget: null,
    simulationPrepared: null,
    simulationError: null,
    agentSignerRequested: false,
  };
}

function protocolConfigured(): boolean {
  return [addresses.factory, addresses.pairRegistry, addresses.assetRegistry, addresses.tokenFactory, addresses.oracleAdapter].every(
    (address) => address !== ZERO_ADDRESS,
  );
}

async function attempt<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

function readAddress(client: ReturnType<typeof appPublicClient>, address: Address, abi: readonly unknown[], functionName: string, args: readonly unknown[]) {
  return client.readContract({ address, abi: abi as never, functionName, args: args as never }) as Promise<Address>;
}

function readBytes32(client: ReturnType<typeof appPublicClient>, address: Address, abi: readonly unknown[], functionName: string, args: readonly unknown[]) {
  return client.readContract({ address, abi: abi as never, functionName, args: args as never }) as Promise<string>;
}

function isZeroBytes(value: string): boolean {
  return value.toLowerCase() === ZERO_BYTES32;
}

function marketStatus(value: unknown): MarketStatusName | null {
  const status = namedNumber(value, "status");
  if (status == null || status < 0 || status >= MARKET.length) return null;
  return MARKET[status];
}

function readAsset(value: unknown): { status: AssetStatusName; symbol: string | null; assetType: string | null } | null {
  const status = namedNumber(value, "status");
  if (status == null || status < 0 || status >= ASSET.length) return null;
  const assetTypeIndex = namedNumber(value, "assetType");
  const symbol = value && typeof value === "object" && "symbol" in value && typeof (value as { symbol: unknown }).symbol === "string"
    ? (value as { symbol: string }).symbol
    : null;
  return {
    status: ASSET[status],
    symbol,
    assetType: assetTypeIndex != null && assetTypeIndex >= 0 && assetTypeIndex < ASSET_TYPES.length ? ASSET_TYPES[assetTypeIndex] : null,
  };
}

function namedNumber(value: unknown, key: string): number | null {
  if (!value || typeof value !== "object" || !(key in value)) return null;
  const raw = (value as Record<string, unknown>)[key];
  if (typeof raw === "number" && Number.isInteger(raw)) return raw;
  if (typeof raw === "bigint") return Number(raw);
  return null;
}

function firstUint(value: unknown): bigint | null {
  if (typeof value === "bigint") return value;
  if (Array.isArray(value) && typeof value[0] === "bigint") return value[0];
  if (value && typeof value === "object" && "graduationTarget" in value) {
    const target = (value as { graduationTarget: unknown }).graduationTarget;
    if (typeof target === "bigint") return target;
  }
  return null;
}

function shortError(err: unknown): string {
  if (err && typeof err === "object" && "shortMessage" in err && typeof (err as { shortMessage: unknown }).shortMessage === "string") {
    return (err as { shortMessage: string }).shortMessage.slice(0, 180);
  }
  if (err instanceof Error) return err.message.slice(0, 180);
  return "Transaction simulation did not prepare.";
}
