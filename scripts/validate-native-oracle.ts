/** Native storage integration tests. Refuses every non-disposable database. */
import assert from 'node:assert/strict';
import { encodeEventTopics, encodeAbiParameters, parseAbiItem, zeroAddress, type Address } from 'viem';
import { nativeDatabaseUrl } from '@/lib/native-database';
import { withNativeApi } from '@/lib/native-api';

async function main(){
 const url=new URL(process.env.PAIRFI_ADMIN_TEST_DATABASE_URL??'');
 assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'54790');assert.equal(url.pathname,'/pairfi_admin_recovery_test');
 process.env.PAIRFI_NATIVE_DATABASE_URL=url.toString();process.env.DATABASE_URL=url.toString();process.env.NEXT_PUBLIC_CHAIN_ID='31337';process.env.PAIRFI_AUTO_VERIFY_TOKENS='false';
 delete process.env.PAIRFI_NATIVE_API_URL;delete process.env.PAIRFI_NATIVE_ORACLE;
 const {prisma,withNativeTransaction}=await import('@/lib/db');
 const {handleLog,loadContext,registerPair}=await import('@/indexer/handlers');
 const {serviceCreator,serviceGetMarket}=await import('@/lib/data/service');
 const {GET:portfolio}=await import('@/app/api/portfolio/[wallet]/route');
 const {loadDeployment}=await import('@/lib/chain/deployment.server');
 const address=(n:number)=>`0x${n.toString(16).padStart(40,'0')}` as Address;
 const quote=address(1),token=address(2),curve=address(3),wallet=address(4),other=address(5),id='0x'+'1'.repeat(64),factory=loadDeployment(31337).factory!;
 const base={id:1,chainId:31337,factory:factory.toLowerCase(),lastBlock:100n};
 try{
  assert.throws(()=>nativeDatabaseUrl({PAIRFI_NATIVE_DATABASE_URL:'postgresql://different-host/pairfi_discovery'}));
  assert.throws(()=>nativeDatabaseUrl({PAIRFI_NATIVE_ORACLE:'1',DATABASE_URL:'postgresql://host/legacy'}));
  assert.equal(nativeDatabaseUrl({PAIRFI_NATIVE_ORACLE:'1',PAIRFI_NATIVE_DATABASE_URL:'postgresql://127.0.0.1/pairfi_native_46630'}),'postgresql://127.0.0.1/pairfi_native_46630');
  console.log('PASS native Oracle selection rejects discovery and legacy fallback');
  await prisma.asset.create({data:{address:quote,chainId:31337,symbol:'USDG',name:'Fixture quote',type:'STABLECOIN',decimals:6,status:'ACTIVE',verificationLevel:'EXPERIMENTAL',addedAt:new Date(),priceUsd:'1',oracleStatus:'HEALTHY'}});
  await prisma.token.create({data:{address:token,name:'Fixture token',symbol:'FIX',totalSupply:'100000000000000000000',creator:wallet,createdAt:new Date(),txHash:'0x'+'2'.repeat(64),blockNumber:100n}});
  await prisma.pair.create({data:{pairId:id,baseToken:token,quoteAsset:quote,bondingCurve:curve,creator:wallet,status:'ACTIVE_CURVE',createdAt:new Date(),blockNumber:100n,txHash:'0x'+'2'.repeat(64),totalSupply:'100000000000000000000',curveSupply:'50000000000000000000',virtualQuote0:'1000000',virtualToken0:'100000000000000000000',graduationTarget:'10000000',priceQuote:'0.01',priceUsd:'0.01'}});
  await prisma.indexerState.create({data:base});
  const ctx=await loadContext({assetRegistry:address(10),pairRegistry:address(11),factory,feeManager:address(12),emergencyManager:address(13),treasury:address(14),tokenFactory:address(15),oracleAdapter:address(16)});
  registerPair(ctx,id,curve,token,null,true);
  const event=parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
  const log={address:token,blockNumber:101n,blockHash:'0x'+'3'.repeat(64),transactionHash:'0x'+'4'.repeat(64),transactionIndex:0,logIndex:0,removed:false,topics:encodeEventTopics({abi:[event],eventName:'Transfer',args:{from:zeroAddress,to:wallet}}),data:encodeAbiParameters([{type:'uint256'}],[10n**18n])};
  async function apply(fail=false){
   return withNativeTransaction(async()=>{
    const state=await prisma.indexerState.findUniqueOrThrow({where:{id:1}});if(state.lastBlock>=101n)return;
    await handleLog(ctx,log as Parameters<typeof handleLog>[1]);
    await prisma.indexerState.update({where:{id:1},data:{lastBlock:101n}});
    if(fail)throw Error('Injected failure before commit');
   });
  }
  await assert.rejects(apply(true));assert.equal(await prisma.holder.count(),0);assert.equal((await prisma.indexerState.findUniqueOrThrow({where:{id:1}})).lastBlock,100n);
  await apply();await apply();assert.equal((await prisma.holder.findFirstOrThrow()).balance.toFixed(0),'1000000000000000000');
  console.log('PASS reconstruction rollback and checkpoint replay preserve exact transfer balance');
  const detail=await serviceGetMarket(id);assert.equal(detail?.market.base.address,token);assert.equal(detail?.market.bondingCurve,curve);assert.equal(detail?.market.pairId,id);
  assert.equal((await serviceCreator(wallet)).tokens.length,1);assert.equal((await serviceCreator(other)).tokens.length,0);
  console.log('PASS native detail retains token/pair/curve; creator ownership follows wallet');
  const response=await portfolio(new Request('http://localhost/api/portfolio/'+wallet),{params:Promise.resolve({wallet})});const p=await response.json();assert.equal(p.positions.length,1);assert.equal(p.created.length,1);
  const empty=await portfolio(new Request('http://localhost/api/portfolio/'+other),{params:Promise.resolve({wallet:other})});assert.equal((await empty.json()).positions.length,0);
  console.log('PASS native holdings and launches stay wallet-scoped');
  let localCalls=0;const handler=withNativeApi(async()=>{localCalls++;return Response.json({local:true});});
  process.env.PAIRFI_NATIVE_API_URL='https://native.example';process.env.PAIRFI_NATIVE_API_TOKEN='x'.repeat(64);
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async(input,init)=>{assert.equal(String(input),'https://native.example/api/markets');const h=new Headers(init?.headers);assert.equal(h.get('x-pairfi-preview-host'),'preview.example');assert.equal(h.get('x-forwarded-host'),null);assert.equal(h.get('authorization'),'Bearer '+'x'.repeat(64));return Response.json({remote:true});};
  try{assert.deepEqual(await (await handler(new Request('https://preview.example/api/markets',{headers:{'x-forwarded-host':'evil.example'}}))).json(),{remote:true});assert.equal(localCalls,0);assert.throws(()=>prisma.pair.count());}
  finally{globalThis.fetch=originalFetch;delete process.env.PAIRFI_NATIVE_API_URL;delete process.env.PAIRFI_NATIVE_API_TOKEN;}
  console.log('PASS native API forwards only to configured origin; direct DB and spoofed hosts blocked');
 }finally{
  delete process.env.PAIRFI_NATIVE_API_URL;
  await prisma.holder.deleteMany();await prisma.pair.deleteMany();await prisma.token.deleteMany();await prisma.asset.deleteMany();await prisma.indexerState.deleteMany();await prisma.$disconnect();
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
