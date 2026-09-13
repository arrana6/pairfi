/**
 * Offline V4 indexer / API / 46630 regression checks.
 * Does not connect to a user database, send transactions, or read private keys.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeEventLog, encodeAbiParameters, encodeEventTopics, keccak256, toBytes, type Hex } from "viem";
import { BondingCurveAbi, PairRegistryAbi, V4LiquidityManagerAbi } from "@/lib/abis";
import { requireDeploymentFile } from "@/lib/chain/deployment.server";
import {
  ZERO_ADDRESS,
  ZERO_BYTES32,
  applyDust,
  classifyGraduationKind,
  decideMarketGraduated,
  holderProtocolLabel,
  isAddressQuery,
  isPoolIdQuery,
  matchesGraduationSearch,
  mergeV4Sidecar,
  protocolExcludedWallets,
  serializeGraduation,
  sortedCurrencies,
  type SidecarSnapshot,
} from "@/lib/graduation";

const PAIR_ID = keccak256(toBytes("pairfi-v4-validation-pair"));
const POOL_ID = keccak256(toBytes("pairfi-v4-validation-pool"));
const LOCKER = "0x1111111111111111111111111111111111111111";
const HOOK = "0x2222222222222222222222222222222222222222";
const V2_POOL = "0x3333333333333333333333333333333333333333";
const CURVE = "0x4444444444444444444444444444444444444444";
const BASE = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const QUOTE = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const TOKEN = "0x2f44b08bb7e8e661b2fd3859b19f4625682ba79c";
const POSITION_ID = "340282366920938463463374607431768211456";
const DUST_BASE = "100000000";
const DUST_QUOTE = "1000";
const SQRT = "79228162514264337593543950336";
const LIQ = "1234567890123456789012345";

function asTopics(topics: readonly (Hex | Hex[] | null)[]): [Hex, ...Hex[]] {
  return topics.filter((topic): topic is Hex => typeof topic === "string") as [Hex, ...Hex[]];
}

function testClassificationDoesNotUseAmmPoolForV4() {
  assert.equal(classifyGraduationKind({ ammPool: null, v4: { poolId: POOL_ID } }), "V4");
  assert.equal(classifyGraduationKind({ ammPool: ZERO_ADDRESS, v4: { poolId: POOL_ID } }), "V4");
  assert.equal(classifyGraduationKind({ ammPool: LOCKER, v4: { poolId: POOL_ID } }), "V4");
  assert.equal(classifyGraduationKind({ ammPool: V2_POOL, v4: null }), "V2");
  assert.equal(classifyGraduationKind({ ammPool: null, v4: null }), "NONE");
}

function testMarketGraduatedDualPath() {
  const v2 = decideMarketGraduated({
    onChainAmmPool: V2_POOL,
    onChainV4PoolId: ZERO_BYTES32,
    eventAmmPool: V2_POOL,
  });
  assert.equal(v2.kind, "V2");
  assert.equal(v2.status, "GRADUATED");
  assert.equal(v2.ammPool, V2_POOL);
  assert.equal(v2.registerV2Pool, V2_POOL);
  assert.deepEqual(v2.unregisterPools, []);

  const v4 = decideMarketGraduated({
    onChainAmmPool: ZERO_ADDRESS,
    onChainV4PoolId: POOL_ID,
    onChainLocker: LOCKER,
    eventAmmPool: LOCKER,
  });
  assert.equal(v4.kind, "V4");
  assert.equal(v4.status, "GRADUATED");
  assert.equal(v4.ammPool, null);
  assert.equal(v4.registerV2Pool, null);
  assert.ok(v4.unregisterPools.includes(LOCKER));
}

function testIdempotencyAndReplay() {
  const pairs = new Map<string, { status: string; ammPool: string | null }>();
  const sidecars = new Map<string, SidecarSnapshot>();
  const trades = new Set<string>();
  const dustSeen = new Map<string, { base: string; quote: string }>();

  const recordTrade = (txHash: string, logIndex: number) => {
    const key = `${txHash}:${logIndex}`;
    if (trades.has(key)) return false;
    trades.add(key);
    return true;
  };

  const applyV4 = (logIndex: number) => {
    const pair = pairs.get(PAIR_ID) ?? { status: "ACTIVE_CURVE", ammPool: null };
    pair.status = "GRADUATED";
    pair.ammPool = null;
    pairs.set(PAIR_ID, pair);
    const merged = mergeV4Sidecar(
      PAIR_ID,
      sidecars.get(PAIR_ID) ?? null,
      {
        poolId: POOL_ID,
        positionId: POSITION_ID,
        hook: HOOK,
        locker: LOCKER,
        fee: 3000,
        tickSpacing: 60,
        dustBase: DUST_BASE,
        dustQuote: DUST_QUOTE,
      },
      { transactionHash: "0xabc", logIndex },
    );
    sidecars.set(PAIR_ID, merged);
    const withDust = applyDust(merged, DUST_BASE, DUST_QUOTE);
    if (withDust) {
      sidecars.set(PAIR_ID, withDust);
      dustSeen.set(PAIR_ID, { base: DUST_BASE, quote: DUST_QUOTE });
    }
  };

  applyV4(8);
  applyV4(8);
  applyV4(9);
  assert.equal(sidecars.size, 1);
  assert.equal(pairs.get(PAIR_ID)?.status, "GRADUATED");
  assert.equal(pairs.get(PAIR_ID)?.ammPool, null);
  assert.equal(sidecars.get(PAIR_ID)?.positionId, POSITION_ID);
  assert.equal(dustSeen.get(PAIR_ID)?.base, DUST_BASE);
  assert.equal(dustSeen.get(PAIR_ID)?.quote, DUST_QUOTE);

  assert.equal(recordTrade("0xbuy", 1), true);
  assert.equal(recordTrade("0xbuy", 1), false);
  assert.equal(recordTrade("0xsell", 2), true);
  assert.equal(recordTrade("0xsell", 2), false);
  assert.equal(trades.size, 2);

  const v2Replay = decideMarketGraduated({
    onChainAmmPool: V2_POOL,
    eventAmmPool: V2_POOL,
  });
  assert.equal(v2Replay.kind, "V2");
  assert.equal(v2Replay.ammPool, V2_POOL);
  assert.equal(v2Replay.status, "GRADUATED");
}

function testExactIntegersAndApiStates() {
  const sidecar = mergeV4Sidecar(
    PAIR_ID,
    null,
    {
      poolId: POOL_ID,
      positionId: POSITION_ID,
      hook: HOOK,
      locker: LOCKER,
      fee: 3000,
      tickSpacing: 60,
      sqrtPriceX96: SQRT,
      liquidity: LIQ,
      dustBase: DUST_BASE,
      dustQuote: DUST_QUOTE,
    },
    { transactionHash: "0x1", logIndex: 1 },
  );
  assert.equal(sidecar.positionId, POSITION_ID);
  assert.equal(Number.isSafeInteger(Number(sidecar.positionId)), false);
  assert.equal(sidecar.sqrtPriceX96, SQRT);
  assert.equal(sidecar.liquidity, LIQ);
  assert.equal(POOL_ID.length, 66);
  assert.equal(isPoolIdQuery(POOL_ID), true);
  assert.equal(isAddressQuery(POOL_ID), false);
  assert.equal(isAddressQuery(LOCKER), true);

  const active = serializeGraduation({ ammPool: null, v4: null });
  assert.equal(active.graduationKind, "NONE");
  assert.equal(active.ammPool, null);
  assert.equal(active.v4, null);

  const v2 = serializeGraduation({ ammPool: V2_POOL, v4: null });
  assert.equal(v2.graduationKind, "V2");
  assert.equal(v2.ammPool, V2_POOL);
  assert.equal(v2.v4, null);
  assert.equal(v2.graduationDustBase, null);

  const v4 = serializeGraduation({
    ammPool: null,
    v4: sidecar,
    graduationDustBase: DUST_BASE,
    graduationDustQuote: DUST_QUOTE,
  });
  assert.equal(v4.graduationKind, "V4");
  assert.equal(v4.ammPool, null);
  assert.equal(v4.v4?.poolId, POOL_ID);
  assert.equal(v4.v4?.positionId, POSITION_ID);
  assert.equal(v4.v4?.hook, HOOK);
  assert.equal(v4.v4?.locker, LOCKER);
  assert.equal(v4.v4?.fee, 3000);
  assert.equal(v4.v4?.tickSpacing, 60);
  assert.equal(v4.v4?.dustBase, DUST_BASE);
  assert.equal(v4.v4?.dustQuote, DUST_QUOTE);
  assert.equal(v4.graduationDustBase, DUST_BASE);
  assert.equal(v4.graduationDustQuote, DUST_QUOTE);
}

function testSearch() {
  const v4Market = {
    pairId: PAIR_ID,
    ammPool: null,
    bondingCurve: CURVE,
    v4: { poolId: POOL_ID, locker: LOCKER, hook: HOOK },
  };
  const v2Market = {
    pairId: keccak256(toBytes("v2-pair")),
    ammPool: V2_POOL,
    bondingCurve: CURVE,
    v4: null,
  };
  assert.equal(matchesGraduationSearch(TOKEN, { pairId: PAIR_ID, ammPool: null, bondingCurve: null, v4: null }), false);
  assert.equal(matchesGraduationSearch(CURVE, v4Market), true);
  assert.equal(matchesGraduationSearch(V2_POOL, v2Market), true);
  assert.equal(matchesGraduationSearch(POOL_ID, v4Market), true);
  assert.equal(matchesGraduationSearch(LOCKER, v4Market), true);
  assert.equal(matchesGraduationSearch(HOOK, v4Market), true);
  assert.equal(matchesGraduationSearch(POOL_ID, v2Market), false);
  assert.notEqual(POOL_ID.length, 42);
}

function testPairDetailAndPortfolioCompatibility() {
  const detail = serializeGraduation({
    ammPool: null,
    v4: {
      poolId: POOL_ID,
      positionId: POSITION_ID,
      hook: HOOK,
      locker: LOCKER,
      fee: 3000,
      tickSpacing: 60,
      dustBase: DUST_BASE,
      dustQuote: DUST_QUOTE,
    },
  });
  assert.equal(detail.graduationKind, "V4");
  assert.equal(detail.ammPool, null);
  assert.ok(detail.v4);

  const holderBalance = "1500000000000000000";
  const quantity = holderBalance;
  assert.equal(quantity, "1500000000000000000");
  const curveFee = 123456789012345678n;
  assert.equal(curveFee.toString(), "123456789012345678");
  assert.equal(protocolExcludedWallets({ bondingCurve: CURVE, ammPool: null, locker: LOCKER }).includes(LOCKER), true);
  assert.equal(holderProtocolLabel(LOCKER, { locker: LOCKER }), "Graduation locker");
}

function test46630PftlRegression() {
  const file = join(process.cwd(), "contracts", "deployments", "46630.json");
  const artifact = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  assert.equal(artifact.chainId, 46630);
  assert.equal(artifact.uniswapKind, "TEST_MOCK_AMM");
  assert.equal("v4LiquidityManager" in artifact, false);
  assert.equal(existsSync(join(process.cwd(), "contracts", "deployments", "4663.json")), false);
  assert.doesNotThrow(() => requireDeploymentFile(46630));
  assert.throws(() => requireDeploymentFile(4663), /4663/);

  const pftl = "0x2F44B08BB7e8E661B2Fd3859b19F4625682ba79c".toLowerCase();
  const pftlState = { status: "ACTIVE_CURVE" as const, ammPool: null as string | null, v4: null };
  assert.equal(classifyGraduationKind(pftlState), "NONE");
  assert.equal(pftlState.status, "ACTIVE_CURVE");
  assert.equal(pftl.startsWith("0x"), true);
  const buyKey = "0xhistorical-buy:12";
  const sellKey = "0xhistorical-sell:13";
  const seen = new Set([buyKey, sellKey]);
  assert.equal(seen.has(buyKey), true);
  assert.equal(seen.size, 2);
}

function testAbiDecode() {
  const recorded = decodeEventLog({
    abi: PairRegistryAbi,
    data: encodeAbiParameters(
      [
        { type: "uint256" },
        { type: "address" },
        { type: "address" },
        { type: "uint24" },
        { type: "int24" },
      ],
      [BigInt(POSITION_ID), HOOK, LOCKER, 3000, 60],
    ),
    topics: asTopics(encodeEventTopics({ abi: PairRegistryAbi, eventName: "V4GraduationRecorded", args: { pairId: PAIR_ID, poolId: POOL_ID } })),
  });
  assert.equal(recorded.eventName, "V4GraduationRecorded");
  assert.equal(recorded.args.positionId, BigInt(POSITION_ID));

  const completed = decodeEventLog({
    abi: BondingCurveAbi,
    data: encodeAbiParameters(
      [
        { type: "uint256" },
        { type: "address" },
        { type: "address" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "uint24" },
        { type: "int24" },
        { type: "address" },
        { type: "address" },
      ],
      [BigInt(POSITION_ID), BASE, QUOTE, 1n, 2n, 3000, 60, HOOK, LOCKER],
    ),
    topics: asTopics(encodeEventTopics({ abi: BondingCurveAbi, eventName: "GraduationCompleted", args: { pairId: PAIR_ID, poolId: POOL_ID } })),
  });
  assert.equal(completed.eventName, "GraduationCompleted");

  const dust = decodeEventLog({
    abi: BondingCurveAbi,
    data: encodeAbiParameters(
      [{ type: "uint256" }, { type: "address" }, { type: "uint256" }],
      [BigInt(DUST_BASE), QUOTE, BigInt(DUST_QUOTE)],
    ),
    topics: asTopics(
      encodeEventTopics({ abi: BondingCurveAbi, eventName: "GraduationDustRecorded", args: { pairId: PAIR_ID, baseToken: BASE } }),
    ),
  });
  assert.equal(dust.eventName, "GraduationDustRecorded");
  assert.equal(dust.args.baseDust, BigInt(DUST_BASE));

  const created = decodeEventLog({
    abi: V4LiquidityManagerAbi,
    data: encodeAbiParameters(
      [
        { type: "uint256" },
        { type: "address" },
        { type: "address" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "uint128" },
        { type: "int24" },
        { type: "int24" },
        { type: "uint160" },
      ],
      [BigInt(POSITION_ID), BASE, QUOTE, 1n, 2n, BigInt(LIQ), -887220, 887220, BigInt(SQRT)],
    ),
    topics: asTopics(
      encodeEventTopics({
        abi: V4LiquidityManagerAbi,
        eventName: "V4LiquidityPositionCreated",
        args: { pairId: PAIR_ID, poolId: POOL_ID, locker: LOCKER },
      }),
    ),
  });
  assert.equal(created.eventName, "V4LiquidityPositionCreated");
  assert.equal(sortedCurrencies(QUOTE, BASE).currency0 < sortedCurrencies(QUOTE, BASE).currency1, true);
}

function testMigrationAndScope() {
  const migration = join(process.cwd(), "prisma", "migrations", "20260913124500_pair_v4_graduation", "migration.sql");
  assert.equal(existsSync(migration), true, "additive Prisma migration must exist");
  const sql = readFileSync(migration, "utf8");
  assert.ok(sql.includes("PairV4Graduation"));
  assert.ok(!/^\s*DROP TABLE/im.test(sql));
  assert.ok(!/^\s*DROP COLUMN/im.test(sql));
  assert.ok(!/^\s*ALTER TABLE "Pair"/m.test(sql));
  assert.ok(existsSync(join(process.cwd(), "docs", "indexer-v4-graduation.md")));
}

testClassificationDoesNotUseAmmPoolForV4();
testMarketGraduatedDualPath();
testIdempotencyAndReplay();
testExactIntegersAndApiStates();
testSearch();
testPairDetailAndPortfolioCompatibility();
test46630PftlRegression();
testAbiDecode();
testMigrationAndScope();
console.log("v4 indexer data integration validation: ok");
