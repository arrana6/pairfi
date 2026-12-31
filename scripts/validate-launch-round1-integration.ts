/** Full application read path against committed schema in a disposable local DB. */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { Client } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/lib/generated/prisma/client";

async function main() {
  const url = new URL(process.env.PAIRFI_TEST_DATABASE_URL ?? "http://invalid");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/pairfi_launch_round1_integration");
  const db = new Client({ connectionString: url.toString() });
  const writer = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }) });
  let reader: PrismaClient | undefined;
  let outbound = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { outbound++; throw new Error("Outbound requests forbidden in local tests"); };
  try {
    await db.connect();
    // Apply only checked-in SQL to this fresh disposable database, never Prisma's hosted build hook.
    for (const migration of readdirSync("prisma/migrations", { withFileTypes: true }).filter(d=>d.isDirectory()).map(d=>d.name).sort()) {
      await db.query(readFileSync(`prisma/migrations/${migration}/migration.sql`, "utf8"));
    }
    const now = new Date();
    const deployment = JSON.parse(readFileSync("contracts/deployments/46630.json", "utf8"));
    await writer.indexerState.create({data:{id:1,lastBlock:1n,chainId:46630,factory:deployment.factory.toLowerCase()}});
    await writer.asset.create({data:{address:'quote',chainId:46630,symbol:'USDG',name:'Quote',type:'STABLECOIN',
      decimals:6,status:'ACTIVE',verificationLevel:'VERIFIED',addedAt:now,priceUsd:'1'}});
    await writer.token.create({data:{address:'base',name:'Native',symbol:'NATIVE',totalSupply:'1000',creator:'creator',createdAt:now,txHash:'native-tx',blockNumber:1n}});
    await writer.pair.create({data:{pairId:'native',baseToken:'base',quoteAsset:'quote',bondingCurve:'curve',creator:'creator',
      status:'ACTIVE_CURVE',createdAt:now,blockNumber:1n,txHash:'native-tx',totalSupply:'1000',curveSupply:'1000',
      virtualQuote0:'1',virtualToken0:'1',graduationTarget:'1000',realQuoteReserve:'2000000',priceUsd:'1',volume24hUsd:'7'}});
    const { USDG_ADDRESS } = await import("@/lib/discovery/constants");
    const bases = Array.from({length:320}, (_,i) => {
      const address = `0x${(i + 3).toString(16).padStart(40, "0")}`;
      return {id:`d-base-${i}`,chainId:4663,address,normalizedAddress:address,name:'External',symbol:'EXT',decimals:18,firstSeenBlock:1n,firstSeenAt:now,source:'test',metadataStatus:'RESOLVED'};
    });
    await writer.discoveredAsset.createMany({data:[
      ...bases,
      {id:'d-quote',chainId:4663,address:USDG_ADDRESS,normalizedAddress:USDG_ADDRESS.toLowerCase(),name:'USDG',symbol:'USDG',decimals:6,firstSeenBlock:1n,firstSeenAt:now,source:'test',metadataStatus:'RESOLVED'},
    ]});
    for (const venueId of ['uniswap-v2','uniswap-v4']) {
      await writer.marketVenue.create({data:{id:venueId,venueId,name:venueId,protocol:venueId,chainId:4663,factory:'factory',version:'test',enabled:true}});
    }
    const rows = Array.from({length:320},(_,i)=>{
      const venueId = i%2 ? 'uniswap-v4' : 'uniswap-v2';
      const poolId = '0x'+i.toString(16).padStart(venueId==='uniswap-v4'?64:40,'0');
      const id = `4663:${venueId}:${poolId}`;
      return {id,marketKey:id,chainId:4663,venueRowId:venueId,venueId,poolId,baseAssetId:`d-base-${i}`,quoteAssetId:'d-quote',
        currency0:'base',currency1:USDG_ADDRESS,createdBlock:BigInt(i),createdAt:now,discoveredAt:now,
        metricsSince:new Date(now.getTime()-25*3600000),status:'ACTIVE',classification:'OTHER_SUPPORTED_DEX',priceQuote:'1',priceUsd:'1',liquidityUsd:String(i)};
    });
    await writer.discoveredMarket.createMany({data:rows});
    await writer.discoveredSwap.create({data:{id:'swap',marketId:rows[319].id,txHash:'swap',logIndex:0,blockNumber:1n,
      timestamp:now,amount0:'1',amount1:'1',baseAmount:'1',quoteAmount:'9000000000',priceQuote:'1',side:'BUY'}});
    for (const venue of ['uniswap-v2','uniswap-v4']) await writer.discoveryMetricCursor.create({data:{
      id:`4663:${venue}`,lastBlock:1n,since:new Date(now.getTime()-25*3600000),through:now}});
    await writer.discoveryMetricBucket.create({data:{marketId:rows[319].id,
      openTime:new Date(Math.floor(now.getTime()/300000)*300000-300000),quoteAmount:'9000000000',trades:1,buys:1,sells:0}});
    // Ranking must survive deletion of every raw trade.
    await writer.discoveredSwap.deleteMany();
    await db.query(`CREATE ROLE pairfi_reader LOGIN;
      GRANT CONNECT ON DATABASE pairfi_launch_round1_integration TO pairfi_reader;
      GRANT USAGE ON SCHEMA public TO pairfi_reader;
      GRANT SELECT ON ALL TABLES IN SCHEMA public TO pairfi_reader;`);
    const readerUrl = new URL(url); readerUrl.username='pairfi_reader';
    reader = new PrismaClient({adapter:new PrismaPg({connectionString:readerUrl.toString()})});
    // lib/db adopts this SELECT-only local client. Discovery catalog reads use the same
    // disposable client through the test override (the database is not named pairfi_discovery).
    (globalThis as typeof globalThis & { prisma?: PrismaClient }).prisma=reader;
    const { setDiscoveryDatabaseForTests } = await import("@/lib/discovery/db");
    setDiscoveryDatabaseForTests(reader);
    const { listHomeMarkets } = await import("@/lib/home/markets");
    const { getDiscoveryMarket, getDiscoveryCandles, getDiscoverySwaps } = await import("@/lib/discovery/queries");
    for (const venue of ['all','uniswap-v2','uniswap-v4','pairfi']) {
      let offset: number | null=0; const seen=new Set<string>(); let count=0;
      do {
        const page=await listHomeMarkets({venue,offset,limit:25});
        assert.equal(page.nativeError,null); assert.equal(page.discoveryError,null);
        assert.notEqual(page.count,null);
        count=page.count!;
        for (const row of page.markets) { assert.ok(!seen.has(row.id)); seen.add(row.id); }
        if (offset===0 && venue==='all') assert.equal(page.markets[0].native,true);
        assert.ok(page.nextOffset===null || page.nextOffset>offset);
        offset=page.nextOffset;
      } while(offset!==null);
      assert.equal(seen.size,count);
    }
    for (const board of ['volume','trending']) {
      const page=await listHomeMarkets({board});
      assert.equal(page.markets[0].id,`discovery:${rows[319].id}`);
      assert.equal(Number(page.markets[0].volume24hUsd),9000);
      assert.equal(page.markets[0].trades24h,1);
    }
    const farDetail = await getDiscoveryMarket(4663, rows[319].venueId, rows[319].poolId);
    assert.equal(farDetail?.market.trades24h, 1, 'own metrics survive related-market page truncation');
    assert.equal(Number(farDetail?.market.volume24hUsd), 9000);
    await writer.discoveryMetricCursor.update({ where: { id: '4663:uniswap-v4' }, data: { since: null } });
    const incompleteDetail = await getDiscoveryMarket(4663, rows[319].venueId, rows[319].poolId);
    assert.equal(incompleteDetail?.market.trades24h, null);
    assert.equal(incompleteDetail?.market.volume24hUsd, null);
    assert.equal(incompleteDetail?.market.metricsCoverage, 'incomplete');
    await writer.discoveryMetricCursor.update({ where: { id: '4663:uniswap-v4' }, data: { since: new Date(now.getTime()-25*3600000) } });
    // Empty-swap details for both venues render under SELECT-only credentials.
    for (const row of rows.slice(0,2)) {
      const detail=await getDiscoveryMarket(4663,row.venueId,row.poolId);
      assert.equal(detail?.market.marketKey,row.id);
      assert.equal(detail?.market.trades24h,0);
      const candles = await getDiscoveryCandles(4663,row.venueId,row.poolId,'5m');
      const swaps = await getDiscoverySwaps(4663,row.venueId,row.poolId);
      assert.ok(candles);
      assert.ok(swaps);
      assert.deepEqual(candles.candles,[]);
      assert.deepEqual(swaps.swaps,[]);
    }
    assert.equal(outbound,0,'detail reads must not attempt RPC ingestion');
    await db.query('REVOKE SELECT ON "IndexerState" FROM pairfi_reader');
    const failed=await listHomeMarkets({});
    assert.ok(failed.nativeError);
    assert.equal(failed.discoveryError,null);
    assert.ok(failed.markets.length>0 && failed.markets.every(m=>!m.native));
    await db.query('GRANT SELECT ON "IndexerState" TO pairfi_reader');
    await db.query('REVOKE SELECT ON "Token" FROM pairfi_reader');
    const hydrationFailed=await listHomeMarkets({});
    assert.ok(hydrationFailed.nativeError);
    assert.equal(hydrationFailed.discoveryError,null);
    await db.query('GRANT SELECT ON "Token" TO pairfi_reader');
    await db.query('REVOKE SELECT ON "MarketVenue" FROM pairfi_reader');
    const externalFailed=await listHomeMarkets({});
    assert.equal(externalFailed.nativeError,null);
    assert.ok(externalFailed.discoveryError);
    assert.deepEqual(externalFailed.markets.map(m=>m.id),['pairfi:native']);
    await db.query('GRANT SELECT ON "MarketVenue" TO pairfi_reader');
    await writer.pair.updateMany({data:{hidden:true}});
    const empty=await listHomeMarkets({venue:'pairfi'});
    assert.equal(empty.nativeError,null);
    assert.equal(empty.count,0);
    console.log('PASS full Prisma read path: pagination, hydration, global rankings, SELECT-only V2/V4 details, zero RPC calls, native failure/empty distinction');
  } finally {
    globalThis.fetch=originalFetch;
    const { setDiscoveryDatabaseForTests } = await import("@/lib/discovery/db");
    setDiscoveryDatabaseForTests(null);
    await reader?.$disconnect(); await writer.$disconnect(); await db.end();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
