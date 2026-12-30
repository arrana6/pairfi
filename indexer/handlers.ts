import { type Address, type Log, decodeEventLog, parseAbiItem, zeroAddress } from "viem";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import type { AssetStatus, MarketStatus, AssetType, VerificationLevel, TradeSide, TradeVenue } from "@/lib/generated/prisma/enums";
import {
  AssetRegistryAbi,
  BondingCurveAbi,
  EmergencyManagerAbi,
  FeeManagerAbi,
  PairFiFactoryAbi,
  PairRegistryAbi,
  TokenFactoryAbi,
  TreasuryManagerAbi,
  MockUniswapV2PairAbi,
  OracleAdapterAbi,
  V4LiquidityManagerAbi,
} from "@/lib/abis";
import { D, ZERO, ammPriceQuote, curvePriceQuote, rawToDecimal, v4TradePriceQuote } from "@/lib/analytics/math";
import { PAIRFI_LAUNCHED_TOKEN_DECIMALS } from "@/lib/trading/v4/constants";
import { decideFromOnChainGraduation, protocolExcludedWallets } from "@/lib/graduation";
import { decodePoolManagerSwap, evaluateV4Swap } from "@/lib/indexer/v4-swap";
import { lower, client, CHAIN_ID } from "./client";
import { currenciesFromBaseQuote, lockerAddress, markV4Graduated, readOnChainGraduation, upsertV4Graduation } from "./graduation";
import { recordTradeSnapshot } from "./snapshots";
import { registerV4Pool, transactionFrom } from "./v4-logs";
import { upsertLaunchedToken } from "@/lib/indexer/launched-token";
import { notifyTokenCreatedForVerification } from "@/lib/verification/auto-job";

const ASSET_TYPES: AssetType[] = ["CRYPTO", "STABLECOIN", "STOCK_TOKEN", "ETF", "COMMODITY", "RWA", "FAN_TOKEN", "OTHER"];
const ASSET_STATUSES: (AssetStatus | null)[] = [null, "PENDING", "ACTIVE", "PAUSED", "DEPRECATED"];
const VERIFICATION: VerificationLevel[] = ["EXPERIMENTAL", "COMMUNITY", "VERIFIED"];
const MARKET_STATUSES: (MarketStatus | null)[] = [
  null,
  "CREATED",
  "ACTIVE_CURVE",
  "GRADUATING",
  "GRADUATED",
  "PAUSED",
  "DEPRECATED",
];

export const ERC20_TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

export type IndexedLog = Log<bigint, number, false> & { blockTimestamp?: bigint };

export type Context = {
  addresses: {
    assetRegistry: Address;
    pairRegistry: Address;
    factory: Address;
    feeManager: Address;
    emergencyManager: Address;
    treasury: Address;
    tokenFactory: Address;
    oracleAdapter: Address;
    v4LiquidityManager?: Address | null;
    v4PoolManager?: Address | null;
  };
  curves: Set<Address>;
  tokens: Set<Address>;
  pools: Set<Address>;
  curveToPair: Map<Address, string>;
  /** All PairFi markets for a launched token. Transfers update token-level holders, not a single pair. */
  tokenToPairs: Map<Address, Set<string>>;
  tokenPrimaryPair: Map<Address, string>;
  poolToPair: Map<Address, string>;
  /** PairFi V4 sidecar poolId (bytes32 hex) → pairId. Not a pool contract subscription. */
  v4PoolIds: Map<string, string>;
  blockTimestamps: Map<bigint, Date>;
  transactions: Map<string, Address>;
};

export async function loadContext(addresses: Context["addresses"]): Promise<Context> {
  const ctx: Context = {
    addresses,
    curves: new Set(),
    tokens: new Set(),
    pools: new Set(),
    curveToPair: new Map(),
    tokenToPairs: new Map(),
    tokenPrimaryPair: new Map(),
    poolToPair: new Map(),
    v4PoolIds: new Map(),
    blockTimestamps: new Map(),
    transactions: new Map(),
  };
  const pairs = await prisma.pair.findMany({
    select: { pairId: true, bondingCurve: true, baseToken: true, ammPool: true, isPrimary: true },
  });
  for (const p of pairs) registerPair(ctx, p.pairId, p.bondingCurve as Address, p.baseToken as Address, p.ammPool as Address | null, p.isPrimary);
  const sidecars = await prisma.pairV4Graduation.findMany({ select: { pairId: true, poolId: true } });
  for (const row of sidecars) registerV4Pool(ctx, row.pairId, row.poolId);
  return ctx;
}

export function registerPair(
  ctx: Context,
  pairId: string,
  curve: Address,
  token: Address,
  pool: Address | null,
  isPrimary = false,
) {
  ctx.curves.add(lower(curve));
  ctx.curveToPair.set(lower(curve), pairId);
  const tokenAddr = lower(token);
  ctx.tokens.add(tokenAddr);
  let set = ctx.tokenToPairs.get(tokenAddr);
  if (!set) {
    set = new Set();
    ctx.tokenToPairs.set(tokenAddr, set);
  }
  set.add(pairId);
  if (isPrimary || !ctx.tokenPrimaryPair.has(tokenAddr)) {
    ctx.tokenPrimaryPair.set(tokenAddr, pairId);
  }
  if (pool && pool !== zeroAddress) {
    ctx.pools.add(lower(pool));
    ctx.poolToPair.set(lower(pool), pairId);
  }
}

export function unregisterPool(ctx: Context, pool: Address | null | undefined) {
  if (!pool || pool === zeroAddress) return;
  const address = lower(pool);
  ctx.pools.delete(address);
  ctx.poolToPair.delete(address);
}

export async function blockTime(ctx: Context, blockNumber: bigint): Promise<Date> {
  const cached = ctx.blockTimestamps.get(blockNumber);
  if (cached) return cached;
  const block = await client.getBlock({ blockNumber });
  const d = new Date(Number(block.timestamp) * 1000);
  ctx.blockTimestamps.set(blockNumber, d);
  if (ctx.blockTimestamps.size > 5000) {
    const first = ctx.blockTimestamps.keys().next().value;
    if (first !== undefined) ctx.blockTimestamps.delete(first);
  }
  return d;
}

/**
 * USD valuation of a quote asset. Uses the cached oracle reading when present, otherwise reads the
 * OracleAdapter immediately so the very first trade of a new asset is valued correctly.
 */
export async function quoteUsdFor(ctx: Context, asset: string, cached: Prisma.Decimal | null): Promise<Prisma.Decimal> {
  if (cached && cached.gt(0)) return cached;
  try {
    const [price] = (await client.readContract({
      address: ctx.addresses.oracleAdapter,
      abi: OracleAdapterAbi,
      functionName: "getPriceUsd",
      args: [asset as Address],
    })) as readonly [bigint, bigint, number];
    const priceUsd = rawToDecimal(price, 18);
    await prisma.asset.update({ where: { address: lower(asset) }, data: { priceUsd } });
    return priceUsd;
  } catch {
    return ZERO;
  }
}

function tryDecode<TAbi extends readonly unknown[]>(abi: TAbi, log: IndexedLog) {
  try {
    return decodeEventLog({ abi, data: log.data, topics: log.topics }) as { eventName: string; args: Record<string, unknown> };
  } catch {
    return null;
  }
}

/** Dispatch a single log to the right handler. Logs must be processed in (block, logIndex) order. */
/** Addresses that become log sources only after the static logs in this range are applied. */
export function dynamicAddressesForLogs(ctx: Context, logs: IndexedLog[]): Address[] {
  const extra = new Set<Address>();
  for (const log of logs) {
    const address = lower(log.address);
    if (address === lower(ctx.addresses.factory)) {
      const decoded = tryDecode(PairFiFactoryAbi, log);
      if (decoded?.eventName === "PairCreated") {
        extra.add(lower(decoded.args.bondingCurve as string));
        extra.add(lower(decoded.args.baseToken as string));
      }
    }
    if (address === lower(ctx.addresses.pairRegistry)) {
      const decoded = tryDecode(PairRegistryAbi, log);
      if (decoded?.eventName === "MarketGraduated") {
        const pool = String(decoded.args.ammPool ?? "");
        if (pool && pool !== zeroAddress) extra.add(lower(pool));
      }
      if (decoded?.eventName === "V4GraduationRecorded") {
        registerV4Pool(ctx, String(decoded.args.pairId), String(decoded.args.poolId));
      }
    }
  }
  return [...new Set<Address>([...ctx.curves, ...ctx.tokens, ...ctx.pools, ...extra])];
}

export async function handleLog(ctx: Context, log: IndexedLog): Promise<void> {
  const address = lower(log.address);
  const a = ctx.addresses;

  if (address === lower(a.assetRegistry)) return handleAssetRegistry(ctx, log);
  if (address === lower(a.tokenFactory)) return handleTokenFactory(ctx, log);
  if (address === lower(a.factory)) return handleFactory(ctx, log);
  if (address === lower(a.pairRegistry)) return handlePairRegistry(ctx, log);
  if (address === lower(a.feeManager)) return handleFeeManager(ctx, log);
  if (address === lower(a.emergencyManager)) return handleEmergency(ctx, log);
  if (address === lower(a.treasury)) return handleTreasury(ctx, log);
  if (a.v4LiquidityManager && address === lower(a.v4LiquidityManager)) return handleV4LiquidityManager(ctx, log);
  if (a.v4PoolManager && address === lower(a.v4PoolManager)) return handleV4PoolManager(ctx, log);
  if (ctx.curves.has(address)) return handleCurve(ctx, log, address);
  if (ctx.pools.has(address)) return handlePool(ctx, log, address);
  if (ctx.tokens.has(address)) return handleTokenTransfer(ctx, log, address);
}

// ---------------------------------------------------------------------------
// Asset registry
// ---------------------------------------------------------------------------

async function handleAssetRegistry(ctx: Context, log: IndexedLog) {
  const decoded = tryDecode(AssetRegistryAbi, log);
  if (!decoded) return;
  const ts = await blockTime(ctx, log.blockNumber!);
  const args = decoded.args;

  switch (decoded.eventName) {
    case "AssetAdded": {
      const token = lower(args.token as string);
      await prisma.asset.upsert({
        where: { address: token },
        create: {
          address: token,
          chainId: Number(args.chainId),
          symbol: args.symbol as string,
          name: args.name as string,
          type: ASSET_TYPES[Number(args.assetType)] ?? "OTHER",
          decimals: Number(args.decimals),
          oracle: (args.oracle as string) === zeroAddress ? null : lower(args.oracle as string),
          status: "PENDING",
          verificationLevel: VERIFICATION[Number(args.verification)] ?? "EXPERIMENTAL",
          addedAt: ts,
          addedTxHash: log.transactionHash!,
        },
        update: {
          symbol: args.symbol as string,
          name: args.name as string,
          decimals: Number(args.decimals),
        },
      });
      return;
    }
    case "AssetUpdated": {
      await prisma.asset.updateMany({
        where: { address: lower(args.token as string) },
        data: { symbol: args.symbol as string, name: args.name as string, type: ASSET_TYPES[Number(args.assetType)] ?? "OTHER" },
      });
      return;
    }
    case "AssetStatusChanged": {
      const status = ASSET_STATUSES[Number(args.current)];
      if (!status) return;
      await prisma.asset.updateMany({ where: { address: lower(args.token as string) }, data: { status } });
      return;
    }
    case "AssetOracleSet": {
      const oracle = args.current as string;
      await prisma.asset.updateMany({
        where: { address: lower(args.token as string) },
        data: { oracle: oracle === zeroAddress ? null : lower(oracle) },
      });
      return;
    }
    case "AssetVerificationSet": {
      await prisma.asset.updateMany({
        where: { address: lower(args.token as string) },
        data: { verificationLevel: VERIFICATION[Number(args.current)] ?? "EXPERIMENTAL" },
      });
      return;
    }
  }
}

// ---------------------------------------------------------------------------
// Token factory / launch factory / pair registry
// ---------------------------------------------------------------------------

async function handleTokenFactory(ctx: Context, log: IndexedLog) {
  const decoded = tryDecode(TokenFactoryAbi, log);
  if (!decoded || decoded.eventName !== "TokenCreated") return;
  const ts = await blockTime(ctx, log.blockNumber!);
  const args = decoded.args;
  const token = lower(args.token as string);
  await upsertLaunchedToken({
    address: token,
    name: args.name as string,
    symbol: args.symbol as string,
    totalSupply: (args.totalSupply as bigint).toString(),
    creator: lower(args.creator as string),
    createdAt: ts,
    txHash: log.transactionHash!,
    blockNumber: log.blockNumber!,
  }, { fromEvent: true });
  ctx.tokens.add(token);
  notifyTokenCreatedForVerification(token);
}

async function handleFactory(ctx: Context, log: IndexedLog) {
  const decoded = tryDecode(PairFiFactoryAbi, log);
  if (!decoded) return;
  const args = decoded.args;
  const ts = await blockTime(ctx, log.blockNumber!);

  if (decoded.eventName === "PairCreated") {
    const pairId = (args.pairId as string).toLowerCase();
    const base = lower(args.baseToken as string);
    const quote = lower(args.quoteAsset as string);
    const curve = lower(args.bondingCurve as string);
    const metadataURI = (args.metadataURI as string) || null;

    const existing = await prisma.pair.findUnique({ where: { pairId } });
    const quarantine = await prisma.pairQuarantine.findUnique({ where: { pairId } });
    if (quarantine && quarantine.releasedAt == null) return;
    if (!existing) {
      const tokenRow = await prisma.token.findUnique({ where: { address: base } });
      if (!tokenRow) {
        await upsertLaunchedToken({
          address: base,
          name: "Unknown",
          symbol: "TOKEN",
          totalSupply: "0",
          creator: lower(args.creator as string),
          createdAt: ts,
          txHash: log.transactionHash!,
          blockNumber: log.blockNumber!,
        });
      }
      const prior = await prisma.pair.count({ where: { baseToken: base } });
      await prisma.pair.create({
        data: {
          pairId,
          baseToken: base,
          quoteAsset: quote,
          bondingCurve: curve,
          creator: lower(args.creator as string),
          status: "ACTIVE_CURVE",
          createdAt: ts,
          blockNumber: log.blockNumber!,
          txHash: log.transactionHash!,
          metadataURI,
          isPrimary: prior === 0,
          totalSupply: ZERO,
          curveSupply: ZERO,
          virtualQuote0: ZERO,
          virtualToken0: ZERO,
          graduationTarget: ZERO,
        },
      });
      await prisma.asset.updateMany({ where: { address: quote }, data: { marketCount: { increment: 1 } } });
    }
    // link off-chain metadata submitted before launch
    if (metadataURI?.startsWith("pairfi://meta/")) {
      const id = metadataURI.replace("pairfi://meta/", "");
      await prisma.tokenMetadata.updateMany({ where: { id, tokenAddress: null }, data: { tokenAddress: base } });
    }
    const created = existing ?? (await prisma.pair.findUnique({ where: { pairId } }));
    registerPair(ctx, pairId, curve, base, null, created?.isPrimary ?? true);
    return;
  }

  if (decoded.eventName === "SecondaryPairActivated") {
    const pairId = (args.pairId as string).toLowerCase();
    const fee = args.activationFee as bigint;
    if (fee > 0n) {
      await recordProtocolFee(ctx, {
        pairId,
        asset: lower(args.feeAsset as string),
        source: "PAIR_ACTIVATION",
        amount: fee,
        log,
      });
    }
    return;
  }

  if (decoded.eventName === "CurveParameters") {
    const pairId = (args.pairId as string).toLowerCase();
    const pair = await prisma.pair.findUnique({ where: { pairId }, include: { quote: true } });
    if (!pair) return;
    const vQ0 = args.virtualQuote0 as bigint;
    const vT0 = args.virtualToken0 as bigint;
    const priceQuote = curvePriceQuote(vQ0, 0n, vT0, 0n, pair.quote.decimals);
    const quoteUsd = await quoteUsdFor(ctx, pair.quoteAsset, pair.quote.priceUsd);
    const priceUsd = priceQuote.mul(quoteUsd);
    await prisma.pair.update({
      where: { pairId },
      data: {
        totalSupply: D((args.totalSupply as bigint).toString()),
        curveSupply: D((args.curveSupply as bigint).toString()),
        virtualQuote0: D(vQ0.toString()),
        virtualToken0: D(vT0.toString()),
        graduationTarget: D((args.graduationTarget as bigint).toString()),
        priceQuote,
        priceUsd,
        marketCapUsd: priceUsd.mul(rawToDecimal(args.totalSupply as bigint, 18)),
        launchPriceUsd: priceUsd,
        launchQuoteUsd: quoteUsd,
      },
    });
    return;
  }
}

async function handlePairRegistry(ctx: Context, log: IndexedLog) {
  const decoded = tryDecode(PairRegistryAbi, log);
  if (!decoded) return;
  const args = decoded.args;
  const pairId = (args.pairId as string)?.toLowerCase();
  if (!pairId) return;

  switch (decoded.eventName) {
    case "MarketStatusChanged": {
      const status = MARKET_STATUSES[Number(args.current)];
      if (!status) return;
      await prisma.pair.updateMany({ where: { pairId }, data: { status } });
      return;
    }
    case "MarketGraduated": {
      const ts = await blockTime(ctx, log.blockNumber!);
      const resolved = await readOnChainGraduation(ctx, pairId);
      const decision = decideFromOnChainGraduation(resolved, String(args.ammPool));
      const data: { graduatedAt: Date; status: "GRADUATED"; ammPool?: string | null } = {
        graduatedAt: ts,
        status: "GRADUATED",
      };
      if (decision.ammPool !== undefined) data.ammPool = decision.ammPool;
      await prisma.pair.updateMany({ where: { pairId }, data });
      if (decision.kind === "V4" && resolved.v4) {
        await upsertV4Graduation(pairId, resolved.v4, log, ts);
        registerV4Pool(ctx, pairId, resolved.v4.poolId);
      }
      for (const pool of decision.unregisterPools) unregisterPool(ctx, pool as Address);
      const pair = await prisma.pair.findUnique({ where: { pairId } });
      if (pair && decision.registerV2Pool) {
        registerPair(ctx, pairId, pair.bondingCurve as Address, pair.baseToken as Address, decision.registerV2Pool as Address, pair.isPrimary);
      }
      return;
    }
    case "V4GraduationRecorded": {
      const ts = await blockTime(ctx, log.blockNumber!);
      await upsertV4Graduation(
        pairId,
        {
          poolId: args.poolId as string,
          positionId: args.positionId as bigint,
          hook: args.hook as string,
          locker: args.locker as string,
          fee: args.fee as number,
          tickSpacing: args.tickSpacing as number,
        },
        log,
        ts,
      );
      registerV4Pool(ctx, pairId, args.poolId as string);
      await markV4Graduated(pairId, ts);
      unregisterPool(ctx, lockerAddress({ locker: args.locker as string }));
      return;
    }
    default:
      return;
  }
}

// ---------------------------------------------------------------------------
// Fees / emergency / treasury
// ---------------------------------------------------------------------------

async function ensureProtocolState() {
  return prisma.protocolState.upsert({
    where: { id: 1 },
    create: { id: 1, creatorFeeBps: 0, protocolFeeBps: 0, launchFee: ZERO, secondaryPairActivationFeeUsd: ZERO },
    update: {},
  });
}

async function recordProtocolFee(
  ctx: Context,
  input: { pairId: string; asset: string; source: string; amount: bigint; log: IndexedLog },
) {
  if (input.amount === 0n) return;
  const ts = await blockTime(ctx, input.log.blockNumber!);
  await prisma.protocolFeeEvent.upsert({
    where: { txHash_logIndex: { txHash: input.log.transactionHash!, logIndex: input.log.logIndex! } },
    create: {
      pairId: input.pairId,
      asset: input.asset,
      source: input.source,
      amount: D(input.amount.toString()),
      txHash: input.log.transactionHash!,
      logIndex: input.log.logIndex!,
      blockNumber: input.log.blockNumber!,
      timestamp: ts,
    },
    update: {},
  });
}

const FEE_TYPES: Record<string, string> = {
  // keccak256("CREATOR_FEE_BPS") etc. are resolved lazily below
};

async function handleFeeManager(ctx: Context, log: IndexedLog) {
  const decoded = tryDecode(FeeManagerAbi, log);
  if (!decoded || decoded.eventName !== "FeeChanged") return;
  const args = decoded.args;
  const ts = await blockTime(ctx, log.blockNumber!);
  await ensureProtocolState();

  const { keccak256, toBytes } = await import("viem");
  if (Object.keys(FEE_TYPES).length === 0) {
    FEE_TYPES[keccak256(toBytes("CREATOR_FEE_BPS"))] = "CREATOR_FEE_BPS";
    FEE_TYPES[keccak256(toBytes("PROTOCOL_FEE_BPS"))] = "PROTOCOL_FEE_BPS";
    FEE_TYPES[keccak256(toBytes("LAUNCH_FEE"))] = "LAUNCH_FEE";
    FEE_TYPES[keccak256(toBytes("SECONDARY_PAIR_ACTIVATION_FEE_USD"))] = "SECONDARY_PAIR_ACTIVATION_FEE_USD";
  }
  const feeType = FEE_TYPES[(args.feeType as string).toLowerCase()] ?? (args.feeType as string);
  const current = (args.current as bigint).toString();

  if (log.transactionHash == null || log.logIndex == null) return;
  await prisma.feeChange.upsert({
    where: { txHash_logIndex: { txHash: log.transactionHash, logIndex: log.logIndex } },
    create: {
      feeType,
      previous: (args.previous as bigint).toString(),
      current,
      changedBy: lower(args.by as string),
      txHash: log.transactionHash,
      logIndex: log.logIndex,
      blockNumber: log.blockNumber!,
      timestamp: ts,
    },
    update: {},
  });
  const data: Record<string, unknown> = {};
  if (feeType === "CREATOR_FEE_BPS") data.creatorFeeBps = Number(current);
  if (feeType === "PROTOCOL_FEE_BPS") data.protocolFeeBps = Number(current);
  if (feeType === "LAUNCH_FEE") data.launchFee = D(current);
  if (feeType === "SECONDARY_PAIR_ACTIVATION_FEE_USD") data.secondaryPairActivationFeeUsd = D(current);
  if (Object.keys(data).length) await prisma.protocolState.update({ where: { id: 1 }, data });
}

async function handleEmergency(_ctx: Context, log: IndexedLog) {
  const decoded = tryDecode(EmergencyManagerAbi, log);
  if (!decoded) return;
  await ensureProtocolState();
  const paused = Boolean(decoded.args.paused);
  switch (decoded.eventName) {
    case "LaunchesPausedSet":
      await prisma.protocolState.update({ where: { id: 1 }, data: { launchesPaused: paused } });
      return;
    case "TradingPausedSet":
      await prisma.protocolState.update({ where: { id: 1 }, data: { tradingPaused: paused } });
      return;
    case "AssetRegistryPausedSet":
      await prisma.protocolState.update({ where: { id: 1 }, data: { assetRegistryPaused: paused } });
      return;
  }
}

async function handleTreasury(ctx: Context, log: IndexedLog) {
  const decoded = tryDecode(TreasuryManagerAbi, log);
  if (!decoded) return;
  const args = decoded.args;
  const ts = await blockTime(ctx, log.blockNumber!);
  if (decoded.eventName === "TreasuryDeposit") {
    await prisma.treasuryTransaction.upsert({
      where: { txHash_logIndex: { txHash: log.transactionHash!, logIndex: log.logIndex! } },
      create: {
        kind: "DEPOSIT",
        token: lower(args.token as string),
        counterparty: lower(args.from as string),
        amount: D((args.amount as bigint).toString()),
        txHash: log.transactionHash!,
        logIndex: log.logIndex!,
        timestamp: ts,
      },
      update: {},
    });
  } else if (decoded.eventName === "TreasuryWithdrawal") {
    await prisma.treasuryTransaction.upsert({
      where: { txHash_logIndex: { txHash: log.transactionHash!, logIndex: log.logIndex! } },
      create: {
        kind: "WITHDRAWAL",
        token: lower(args.token as string),
        counterparty: lower(args.to as string),
        amount: D((args.amount as bigint).toString()),
        reason: args.reason as string,
        by: lower(args.by as string),
        txHash: log.transactionHash!,
        logIndex: log.logIndex!,
        timestamp: ts,
      },
      update: {},
    });
  }
}

// ---------------------------------------------------------------------------
// Bonding curve trades
// ---------------------------------------------------------------------------

async function handleCurve(ctx: Context, log: IndexedLog, curve: Address) {
  const decoded = tryDecode(BondingCurveAbi, log);
  if (!decoded) return;
  const pairId = ctx.curveToPair.get(curve);
  if (!pairId) return;
  const args = decoded.args;

  if (decoded.eventName === "Buy" || decoded.eventName === "Sell") {
    const ts = await blockTime(ctx, log.blockNumber!);
    const pair = await prisma.pair.findUnique({ where: { pairId }, include: { quote: true } });
    if (!pair) return;
    const isBuy = decoded.eventName === "Buy";
    const wallet = lower((isBuy ? args.buyer : args.seller) as string);
    const quoteAmount = (isBuy ? args.quoteIn : args.quoteOut) as bigint;
    const tokenAmount = (isBuy ? args.tokensOut : args.tokensIn) as bigint;
    const fee = args.fee as bigint;
    const realQuoteReserve = args.realQuoteReserve as bigint;
    const tokensSold = args.tokensSold as bigint;

    await recordTrade(ctx, {
      pair,
      pairId,
      wallet,
      side: isBuy ? "BUY" : "SELL",
      venue: "CURVE",
      amountIn: isBuy ? quoteAmount : tokenAmount,
      amountOut: isBuy ? tokenAmount : quoteAmount,
      quoteAmount,
      tokenAmount,
      fee,
      ts,
      log,
      priceQuote: curvePriceQuote(
        BigInt(pair.virtualQuote0.toFixed(0)),
        realQuoteReserve,
        BigInt(pair.virtualToken0.toFixed(0)),
        tokensSold,
        pair.quote.decimals,
      ),
      curveState: { realQuoteReserve, tokensSold },
    });
    return;
  }

  if (decoded.eventName === "GraduationReached") {
    await prisma.pair.updateMany({ where: { pairId }, data: { status: "GRADUATING" } });
    return;
  }

  if (decoded.eventName === "GraduationCompleted") {
    const ts = await blockTime(ctx, log.blockNumber!);
    const currencies = currenciesFromBaseQuote(args.base as string, args.quote as string);
    await upsertV4Graduation(
      pairId,
      {
        poolId: args.poolId as string,
        positionId: args.positionId as bigint,
        hook: args.hook as string,
        locker: args.locker as string,
        fee: args.fee as number,
        tickSpacing: args.tickSpacing as number,
        currency0: currencies.currency0,
        currency1: currencies.currency1,
        baseAmount: args.baseAmount as bigint,
        quoteAmount: args.quoteAmount as bigint,
      },
      log,
      ts,
    );
    registerV4Pool(ctx, pairId, args.poolId as string);
    await markV4Graduated(pairId, ts);
    unregisterPool(ctx, lockerAddress({ locker: args.locker as string }));
    return;
  }

  if (decoded.eventName === "ProtocolFeesSwept") {
    const pair = await prisma.pair.findUnique({ where: { pairId }, select: { quoteAsset: true } });
    if (pair) {
      await recordProtocolFee(ctx, {
        pairId,
        asset: pair.quoteAsset,
        source: "CURVE_TRADING",
        amount: args.amount as bigint,
        log,
      });
    }
    return;
  }

  if (decoded.eventName === "GraduationDustRecorded") {
    // Update-only: do not invent a sidecar without a valid bytes32 poolId.
    // Production graduate() emits PairRegistry sidecar events (static) before this curve log.
    const dustPairId = ((args.pairId as string) || pairId).toLowerCase();
    await prisma.pairV4Graduation.updateMany({
      where: { pairId: dustPairId },
      data: {
        dustBase: D((args.baseDust as bigint).toString()),
        dustQuote: D((args.quoteDust as bigint).toString()),
      },
    });
  }
}

/** Optional extras only. Graduation status comes from PairRegistry; 46630 does not configure this address. */
async function handleV4LiquidityManager(ctx: Context, log: IndexedLog) {
  const decoded = tryDecode(V4LiquidityManagerAbi, log);
  if (!decoded || decoded.eventName !== "V4LiquidityPositionCreated") return;
  const args = decoded.args;
  const pairId = (args.pairId as string).toLowerCase();
  const ts = await blockTime(ctx, log.blockNumber!);
  await upsertV4Graduation(
    pairId,
    {
      poolId: args.poolId as string,
      positionId: args.positionId as bigint,
      hook: zeroAddress,
      locker: args.locker as string,
      fee: 0,
      tickSpacing: 0,
      currency0: args.currency0 as string,
      currency1: args.currency1 as string,
      sqrtPriceX96: args.sqrtPriceX96 as bigint,
      tickLower: args.tickLower as number,
      tickUpper: args.tickUpper as number,
      liquidity: args.liquidity as bigint,
    },
    log,
    ts,
  );
  registerV4Pool(ctx, pairId, args.poolId as string);
  unregisterPool(ctx, lockerAddress({ locker: args.locker as string }));
}

// ---------------------------------------------------------------------------
// AMM pool (Uniswap V2 compatible): Sync gives reserves, Swap gives trades.
// V4 post-graduation swaps are ingested from the single PoolManager, not from ammPool.
// ---------------------------------------------------------------------------

const poolTokenOrder = new Map<Address, { token0: Address; token1: Address }>();

async function poolOrder(pool: Address) {
  const cached = poolTokenOrder.get(pool);
  if (cached) return cached;
  const [token0, token1] = await Promise.all([
    client.readContract({ address: pool, abi: MockUniswapV2PairAbi, functionName: "token0" }),
    client.readContract({ address: pool, abi: MockUniswapV2PairAbi, functionName: "token1" }),
  ]);
  const order = { token0: lower(token0 as string), token1: lower(token1 as string) };
  poolTokenOrder.set(pool, order);
  return order;
}

const latestReserves = new Map<Address, { base: bigint; quote: bigint }>();

async function handlePool(ctx: Context, log: IndexedLog, pool: Address) {
  const decoded = tryDecode(MockUniswapV2PairAbi, log);
  if (!decoded) return;
  const pairId = ctx.poolToPair.get(pool);
  if (!pairId) return;
  const pair = await prisma.pair.findUnique({ where: { pairId }, include: { quote: true } });
  if (!pair) return;
  const order = await poolOrder(pool);
  const baseIs0 = order.token0 === lower(pair.baseToken);
  const args = decoded.args;

  if (decoded.eventName === "Sync") {
    const r0 = args.reserve0 as bigint;
    const r1 = args.reserve1 as bigint;
    const base = baseIs0 ? r0 : r1;
    const quote = baseIs0 ? r1 : r0;
    latestReserves.set(pool, { base, quote });
    const priceQuote = ammPriceQuote(base, quote, pair.quote.decimals);
    const quoteUsd = await quoteUsdFor(ctx, pair.quoteAsset, pair.quote.priceUsd);
    const priceUsd = priceQuote.mul(quoteUsd);
    await prisma.pair.update({
      where: { pairId },
      data: {
        priceQuote,
        priceUsd,
        marketCapUsd: priceUsd.mul(rawToDecimal(pair.totalSupply, 18)),
        liquidityUsd: rawToDecimal(quote, pair.quote.decimals).mul(quoteUsd).mul(2),
      },
    });
    return;
  }

  if (decoded.eventName === "Swap") {
    const ts = await blockTime(ctx, log.blockNumber!);
    const a0In = args.amount0In as bigint;
    const a1In = args.amount1In as bigint;
    const a0Out = args.amount0Out as bigint;
    const a1Out = args.amount1Out as bigint;
    const baseIn = baseIs0 ? a0In : a1In;
    const baseOut = baseIs0 ? a0Out : a1Out;
    const quoteIn = baseIs0 ? a1In : a0In;
    const quoteOut = baseIs0 ? a1Out : a0Out;
    const isBuy = baseOut > 0n;
    const reserves = latestReserves.get(pool);
    const priceQuote = reserves ? ammPriceQuote(reserves.base, reserves.quote, pair.quote.decimals) : pair.priceQuote;
    await recordTrade(ctx, {
      pair,
      pairId,
      wallet: lower(args.to as string),
      side: isBuy ? "BUY" : "SELL",
      venue: "AMM",
      amountIn: isBuy ? quoteIn : baseIn,
      amountOut: isBuy ? baseOut : quoteOut,
      quoteAmount: isBuy ? quoteIn : quoteOut,
      tokenAmount: isBuy ? baseOut : baseIn,
      fee: 0n,
      ts,
      log,
      priceQuote,
    });
  }
}

// ---------------------------------------------------------------------------
// Uniswap V4 PoolManager (single global contract). Membership is sidecar poolId.
// Holders still come from ERC-20 Transfer logs — do not apply Swap deltas twice.
// ---------------------------------------------------------------------------

async function handleV4PoolManager(ctx: Context, log: IndexedLog) {
  const decoded = decodePoolManagerSwap({ data: log.data, topics: log.topics });
  if (!decoded) return;
  const pairId = ctx.v4PoolIds.get(decoded.poolId);
  if (!pairId) return;

  const existing = await prisma.trade.findUnique({
    where: { txHash_logIndex: { txHash: log.transactionHash!, logIndex: log.logIndex! } },
  });
  if (existing) return;

  const pair = await prisma.pair.findUnique({
    where: { pairId },
    include: { quote: true, v4Graduation: true },
  });
  if (!pair?.v4Graduation) {
    console.warn(`[indexer] v4 swap skip missing_sidecar pool=${decoded.poolId} tx=${log.transactionHash} log=${log.logIndex}`);
    return;
  }

  const txFrom = log.transactionHash ? await transactionFrom(ctx, log.transactionHash) : null;
  const decision = evaluateV4Swap({
    event: decoded,
    pair: {
      pairId,
      baseToken: pair.baseToken,
      quoteAsset: pair.quoteAsset,
      baseDecimals: PAIRFI_LAUNCHED_TOKEN_DECIMALS,
      quoteDecimals: pair.quote.decimals,
      v4: pair.v4Graduation,
    },
    txFrom,
  });
  if (decision.status === "ignored") {
    if (decision.reason !== "unknown_pool") {
      console.warn(
        `[indexer] v4 swap skip ${decision.reason} pool=${decoded.poolId} sender=${decoded.sender} tx=${log.transactionHash} log=${log.logIndex}`,
      );
    }
    return;
  }

  const ts = await blockTime(ctx, log.blockNumber!);
  await recordTrade(ctx, {
    pair,
    pairId,
    wallet: decision.trade.wallet,
    side: decision.trade.side,
    venue: "V4",
    amountIn: decision.trade.amountIn,
    amountOut: decision.trade.amountOut,
    quoteAmount: decision.trade.quoteAmount,
    tokenAmount: decision.trade.baseAmount,
    fee: 0n,
    ts,
    log,
    priceQuote: v4TradePriceQuote(decision.trade.baseAmount, decision.trade.quoteAmount, pair.quote.decimals),
    poolId: decision.trade.poolId,
    poolFeePips: decision.trade.poolFeePips,
  });
}

// ---------------------------------------------------------------------------
// Token transfers → holders
// ---------------------------------------------------------------------------

async function handleTokenTransfer(ctx: Context, log: IndexedLog, token: Address) {
  let decoded: { args: { from: Address; to: Address; value: bigint } };
  try {
    decoded = decodeEventLog({ abi: [ERC20_TRANSFER], data: log.data, topics: log.topics }) as typeof decoded;
  } catch {
    return;
  }
  const pairs = ctx.tokenToPairs.get(token);
  if (!pairs || pairs.size === 0) return;
  const { from, to, value } = decoded.args;
  if (value === 0n || lower(from) === lower(to)) return;
  if (log.transactionHash == null || log.logIndex == null || log.blockNumber == null) return;
  const already = await prisma.nativeHolderDelta.findFirst({
    where: { chainId: CHAIN_ID, txHash: log.transactionHash, logIndex: log.logIndex },
  });
  if (already) return;
  const delta = D(value.toString());
  const primaryPairId = ctx.tokenPrimaryPair.get(token) ?? [...pairs][0];

  const apply = async (wallet: Address, sign: 1 | -1) => {
    const w = lower(wallet);
    if (w === zeroAddress) return;
    await prisma.nativeHolderDelta.create({
      data: {
        chainId: CHAIN_ID,
        txHash: log.transactionHash!,
        logIndex: log.logIndex!,
        wallet: w,
        tokenAddress: token,
        delta: sign === 1 ? delta : delta.neg(),
        blockNumber: log.blockNumber!,
      },
    });
    await prisma.holder.upsert({
      where: { tokenAddress_wallet: { tokenAddress: token, wallet: w } },
      create: { tokenAddress: token, pairId: primaryPairId, wallet: w, balance: sign === 1 ? delta : delta.neg() },
      update: { balance: sign === 1 ? { increment: delta } : { decrement: delta } },
    });
  };
  await apply(from, -1);
  await apply(to, 1);

  const allPairs = await prisma.pair.findMany({
    where: { baseToken: token },
    select: { pairId: true, bondingCurve: true, ammPool: true, v4Graduation: { select: { locker: true } } },
  });
  const excluded = [
    ...new Set(
      allPairs.flatMap((pair) =>
        protocolExcludedWallets({
          bondingCurve: pair.bondingCurve,
          ammPool: pair.ammPool,
          locker: pair.v4Graduation?.locker,
        }),
      ),
    ),
  ];
  const holderCount = await prisma.holder.count({
    // External holders only: zero balances and protocol wallets (curve / AMM / locker) are excluded.
    where: { tokenAddress: token, balance: { gt: 0 }, wallet: { notIn: excluded } },
  });
  await prisma.pair.updateMany({ where: { baseToken: token }, data: { holderCount } });
}

// ---------------------------------------------------------------------------
// Shared trade recording (curve + V2 AMM + V4)
// ---------------------------------------------------------------------------

type TradeInput = {
  pair: Prisma.PairGetPayload<{ include: { quote: true } }>;
  pairId: string;
  wallet: Address;
  side: TradeSide;
  venue: TradeVenue;
  amountIn: bigint;
  amountOut: bigint;
  quoteAmount: bigint;
  tokenAmount: bigint;
  fee: bigint;
  ts: Date;
  log: IndexedLog;
  priceQuote: Prisma.Decimal;
  curveState?: { realQuoteReserve: bigint; tokensSold: bigint };
  poolId?: string | null;
  poolFeePips?: number | null;
};

async function recordTrade(ctx: Context, t: TradeInput) {
  const quoteUsd = await quoteUsdFor(ctx, t.pair.quoteAsset, t.pair.quote.priceUsd);
  const quoteDec = rawToDecimal(t.quoteAmount, t.pair.quote.decimals);
  const valueUsd = quoteDec.mul(quoteUsd);
  const priceUsd = t.priceQuote.mul(quoteUsd);

  const existing = await prisma.trade.findUnique({
    where: { txHash_logIndex: { txHash: t.log.transactionHash!, logIndex: t.log.logIndex! } },
  });
  if (existing) return;

  await prisma.trade.create({
    data: {
      pairId: t.pairId,
      txHash: t.log.transactionHash!,
      logIndex: t.log.logIndex!,
      blockNumber: t.log.blockNumber!,
      timestamp: t.ts,
      wallet: t.wallet,
      side: t.side,
      venue: t.venue,
      amountIn: D(t.amountIn.toString()),
      amountOut: D(t.amountOut.toString()),
      fee: D(t.fee.toString()),
      priceQuote: t.priceQuote,
      priceUsd,
      valueUsd,
      poolId: t.poolId ?? null,
      poolFeePips: t.poolFeePips ?? null,
    },
  });

  const pairData: Prisma.PairUpdateInput = {
    priceQuote: t.priceQuote,
    priceUsd,
    marketCapUsd: priceUsd.mul(rawToDecimal(t.pair.totalSupply, 18)),
    volumeTotalUsd: { increment: valueUsd },
    tradeCount: { increment: 1 },
    lastTradeAt: t.ts,
    ...(t.side === "BUY" ? { buyCount: { increment: 1 } } : { sellCount: { increment: 1 } }),
  };
  if (t.curveState) {
    pairData.realQuoteReserve = D(t.curveState.realQuoteReserve.toString());
    pairData.tokensSold = D(t.curveState.tokensSold.toString());
    // curve liquidity = redeemable quote reserve value
    pairData.liquidityUsd = rawToDecimal(t.curveState.realQuoteReserve, t.pair.quote.decimals).mul(quoteUsd);
  }
  await prisma.pair.update({ where: { pairId: t.pairId }, data: pairData });
  await prisma.asset.update({ where: { address: t.pair.quoteAsset }, data: { volumeTotalUsd: { increment: valueUsd } } });

  await updatePosition(t, valueUsd);
  await recordTradeSnapshot(t.pairId, t.ts, t.priceQuote, priceUsd, quoteUsd, valueUsd);

  const uniqueTraders = await prisma.trade.findMany({ where: { pairId: t.pairId }, distinct: ["wallet"], select: { wallet: true } });
  await prisma.pair.update({ where: { pairId: t.pairId }, data: { uniqueTraders: uniqueTraders.length } });
}

async function updatePosition(t: TradeInput, valueUsd: Prisma.Decimal) {
  const key = { pairId_wallet: { pairId: t.pairId, wallet: t.wallet } };
  const qty = D(t.tokenAmount.toString());
  const quoteRaw = D(t.quoteAmount.toString());
  const existing = await prisma.position.findUnique({ where: key });

  if (t.side === "BUY") {
    if (!existing) {
      await prisma.position.create({
        data: {
          pairId: t.pairId,
          wallet: t.wallet,
          quantity: qty,
          costBasisQuote: quoteRaw,
          costBasisUsd: valueUsd,
          totalBoughtUsd: valueUsd,
          tradeCount: 1,
          firstTradeAt: t.ts,
        },
      });
    } else {
      await prisma.position.update({
        where: key,
        data: {
          quantity: { increment: qty },
          costBasisQuote: { increment: quoteRaw },
          costBasisUsd: { increment: valueUsd },
          totalBoughtUsd: { increment: valueUsd },
          tradeCount: { increment: 1 },
        },
      });
    }
    return;
  }

  // SELL: release proportional cost basis, realize the difference
  if (!existing || existing.quantity.lte(0)) {
    await prisma.position.upsert({
      where: key,
      create: {
        pairId: t.pairId,
        wallet: t.wallet,
        quantity: ZERO,
        totalSoldUsd: valueUsd,
        realizedPnlUsd: valueUsd,
        tradeCount: 1,
        firstTradeAt: t.ts,
      },
      update: { totalSoldUsd: { increment: valueUsd }, realizedPnlUsd: { increment: valueUsd }, tradeCount: { increment: 1 } },
    });
    return;
  }
  const sellQty = qty.gt(existing.quantity) ? existing.quantity : qty;
  const fraction = sellQty.div(existing.quantity);
  const releasedUsd = existing.costBasisUsd.mul(fraction);
  const releasedQuote = existing.costBasisQuote.mul(fraction);
  await prisma.position.update({
    where: key,
    data: {
      quantity: existing.quantity.minus(sellQty).toFixed(0),
      costBasisUsd: existing.costBasisUsd.minus(releasedUsd),
      costBasisQuote: existing.costBasisQuote.minus(releasedQuote).toFixed(0),
      realizedPnlUsd: { increment: valueUsd.minus(releasedUsd) },
      totalSoldUsd: { increment: valueUsd },
      tradeCount: { increment: 1 },
    },
  });
}
