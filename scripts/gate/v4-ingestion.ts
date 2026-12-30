import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics, zeroAddress, type Address, type Hex } from 'viem';
import { PoolManagerAbi } from '@/lib/abis';
import { D } from '@/lib/analytics/math';
import { derivePoolId } from '@/lib/trading/v4/pool-key';
import type { Context, IndexedLog } from '@/indexer/handlers';
import type { PrismaClient } from '@/lib/generated/prisma/client';

export async function testV4Ingestion() {
  const base = `0x${'11'.repeat(20)}` as Address, quote = `0x${'22'.repeat(20)}` as Address;
  const manager = `0x${'33'.repeat(20)}` as Address, wallet = `0x${'44'.repeat(20)}` as Address, router = `0x${'55'.repeat(20)}` as Address;
  const hook = `0x${'77'.repeat(20)}` as Address;
  const poolId = derivePoolId({ currency0: base, currency1: quote, fee: 3000, tickSpacing: 60, hooks: hook });
  const pair = { pairId: 'fixture-pair', baseToken: base, quoteAsset: quote, totalSupply: D('1000000000000000000000000'), ammPool: null,
    quote: { decimals: 6, priceUsd: D(1) }, v4Graduation: { poolId, currency0: base, currency1: quote, fee: 3000, tickSpacing: 60, hook } };
  type Trade = { txHash: string; logIndex: number; wallet: string; side: string; venue: string; priceQuote: { toString(): string }; valueUsd: { toString(): string }; poolId: string; amountIn: { toString(): string }; amountOut: { toString(): string } };
  const trades = new Map<string, Trade>();
  const checkpoints: unknown[] = [];
  let pairUpdates = 0;
  const noop = async () => ({});
  const stub = {
    pairV4Graduation: { findMany: async () => [{ pairId: pair.pairId, poolId }] },
    pair: { findUnique: async () => pair, update: async () => { pairUpdates++; return pair; } },
    trade: { findUnique: async ({ where }: { where: { txHash_logIndex: { txHash: string; logIndex: number } } }) => trades.get(`${where.txHash_logIndex.txHash}:${where.txHash_logIndex.logIndex}`) ?? null,
      create: async ({ data }: { data: Trade }) => { const key = `${data.txHash}:${data.logIndex}`; assert.ok(!trades.has(key)); trades.set(key, data); return data; }, findMany: async () => [{ wallet }] },
    asset: { update: noop }, position: { findUnique: async () => null, create: noop, upsert: noop }, priceSnapshot: { findUnique: async () => null, create: noop },
    indexerState: { upsert: async (value: unknown) => { checkpoints.push(value); return {}; } },
  };
  const globals = globalThis as unknown as { prisma?: PrismaClient };
  const previous = globals.prisma;
  globals.prisma = stub as unknown as PrismaClient;
  const { client } = await import('@/indexer/client');
  const { ingestBlockRange } = await import('@/indexer/ingest');
  const savedGetLogs = client.getLogs, savedGetTransaction = client.getTransaction;
  const tx = `0x${'66'.repeat(32)}` as Hex;
  const makeLog = (logIndex: number): IndexedLog => ({ address: manager, blockNumber: 12n, blockHash: tx, transactionHash: tx, transactionIndex: 0, logIndex, removed: false,
    topics: encodeEventTopics({ abi: PoolManagerAbi, eventName: 'Swap', args: { id: poolId, sender: router } }) as [Hex, ...Hex[]],
    data: encodeAbiParameters([{ type: 'int128' }, { type: 'int128' }, { type: 'uint160' }, { type: 'uint128' }, { type: 'int24' }, { type: 'uint24' }], [1000000000000000000n, -2500000n, 1n << 96n, 1n, 0, 3000]) });
  let rpcCalls = 0, txCalls = 0;
  client.getLogs = (async (args: { address?: unknown }) => { rpcCalls++; return args.address === manager ? [makeLog(7), makeLog(3)] : []; }) as typeof client.getLogs;
  client.getTransaction = (async () => { txCalls++; return { from: wallet }; }) as unknown as typeof client.getTransaction;
  const ctx: Context = { addresses: { assetRegistry: zeroAddress, pairRegistry: zeroAddress, factory: zeroAddress, feeManager: zeroAddress, emergencyManager: zeroAddress, treasury: zeroAddress, tokenFactory: zeroAddress, oracleAdapter: zeroAddress, v4PoolManager: manager },
    curves: new Set(), tokens: new Set(), pools: new Set(), curveToPair: new Map(), tokenToPairs: new Map(), tokenPrimaryPair: new Map(), poolToPair: new Map(), v4PoolIds: new Map(), blockTimestamps: new Map([[12n, new Date('2026-10-18T00:00:00Z')]]), transactions: new Map() };
  try {
    const first = await ingestBlockRange(ctx, 12n, 12n, zeroAddress);
    assert.equal(first.logCount, 2);
    assert.deepEqual([...trades.values()].map(t => t.logIndex), [3, 7], 'ingestion sorts multiple V4 logs');
    for (const t of trades.values()) {
      assert.equal(t.wallet, wallet, 'attribute to transaction.from, never router sender');
      assert.equal(t.side, 'BUY'); assert.equal(t.venue, 'V4'); assert.equal(t.poolId, poolId);
      assert.equal(t.priceQuote.toString(), '2.5'); assert.equal(t.valueUsd.toString(), '2.5');
      assert.equal(t.amountIn.toString(), '2500000'); assert.equal(t.amountOut.toString(), '1000000000000000000');
    }
    const effects = pairUpdates;
    await ingestBlockRange(ctx, 12n, 12n, zeroAddress);
    assert.equal(trades.size, 2); assert.equal(pairUpdates, effects, 'replay cannot increment effects');
    assert.equal(checkpoints.length, 2); assert.equal(txCalls, 1); assert.equal(rpcCalls, 4);
    console.log('V4 ingestion: PASS (real fetch/filter/dispatch/handler, transaction sender, decimals, multiple logs, replay)');
  } finally { client.getLogs = savedGetLogs; client.getTransaction = savedGetTransaction; globals.prisma = previous; }
}
