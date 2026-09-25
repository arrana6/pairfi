/** Native-only event recovery. Read-only EVM calls; all writes target the dedicated Oracle DB. */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { decodeEventLog, erc20Abi, zeroAddress, type Address } from 'viem';
import { prisma, withNativeTransaction } from '@/lib/db';
import { nativeDatabaseUrl } from '@/lib/native-database';
import { client, resolveAddresses, CHAIN_ID, START_BLOCK, lower } from '@/indexer/client';
import { loadContext, handleLog, type IndexedLog, type Context } from '@/indexer/handlers';
import { ensureNarratives, refreshOracles, refreshPairs } from '@/indexer/tick';
import { readOnchainRegistryAssets } from '@/lib/chain/registry-assets.server';
import { PairFiFactoryAbi, TokenFactoryAbi, PairRegistryAbi, BondingCurveAbi, FeeManagerAbi, EmergencyManagerAbi } from '@/lib/abis';
import { onChainRoles } from '@/lib/admin/authority.server';

const addresses=resolveAddresses();
const statuses=['CREATED','CREATED','ACTIVE_CURVE','GRADUATING','GRADUATED','PAUSED','DEPRECATED'] as const;
function sort(a:IndexedLog,b:IndexedLog){return a.blockNumber===b.blockNumber?a.logIndex-b.logIndex:a.blockNumber<b.blockNumber?-1:1;}
async function logs(address:Address[],fromBlock:bigint,toBlock:bigint):Promise<IndexedLog[]>{
 if(!address.length)return [];
 try{return await client.getLogs({address,fromBlock,toBlock}) as IndexedLog[];}catch(e){
  if(toBlock-fromBlock<1000n)throw e;
  const mid=(toBlock+fromBlock)/2n;
  return [...await logs(address,fromBlock,mid),...await logs(address,mid+1n,toBlock)];
 }
}
async function ingest(ctx:Context,from:bigint,to:bigint){
 const staticAddresses=[addresses.assetRegistry,addresses.tokenFactory,addresses.factory,addresses.pairRegistry,addresses.feeManager,addresses.emergencyManager,addresses.treasury];
 const staticLogs=await logs(staticAddresses,from,to);staticLogs.sort(sort);
 const dynamic=new Set<Address>([...ctx.tokens,...ctx.curves,...ctx.pools]);
 // Discover addresses without mutating data, so all events (including constructor transfers) are fetched.
 for(const log of staticLogs){
  try{
   if(lower(log.address)===lower(addresses.factory)){
    const d=decodeEventLog({abi:PairFiFactoryAbi,...log});if(d.eventName==='PairCreated'){dynamic.add(lower(d.args.baseToken));dynamic.add(lower(d.args.bondingCurve));}
   }else if(lower(log.address)===lower(addresses.tokenFactory)){
    const d=decodeEventLog({abi:TokenFactoryAbi,...log});if(d.eventName==='TokenCreated')dynamic.add(lower(d.args.token));
   }else if(lower(log.address)===lower(addresses.pairRegistry)){
    const d=decodeEventLog({abi:PairRegistryAbi,...log});if(d.eventName==='MarketGraduated'&&d.args.ammPool!==zeroAddress)dynamic.add(lower(d.args.ammPool));
   }
  }catch{/* Unrelated protocol event. */}
 }
 const extra=await logs([...dynamic],from,to);
 const all=[...staticLogs,...extra].sort(sort);
 for(const blockNumber of new Set(all.map(l=>l.blockNumber))){const block=await client.getBlock({blockNumber});ctx.blockTimestamps.set(blockNumber,new Date(Number(block.timestamp)*1000));}
 await withNativeTransaction(async()=>{
  await prisma.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(46630, 1)`;
  const state=await prisma.indexerState.findUnique({where:{id:1}});
  assert.equal(state?.lastBlock??START_BLOCK-1n,from-1n,'Concurrent recovery or noncontiguous checkpoint');
  // Materialize factory identities/parameters before dynamic effects. This preserves constructor mints,
  // while dynamic trades/transfers themselves retain strict (block, logIndex) order.
  for(const log of staticLogs)await handleLog(ctx,log);
  for(const log of extra.sort(sort))await handleLog(ctx,log);
  await prisma.indexerState.upsert({where:{id:1},create:{id:1,chainId:46630,factory:lower(addresses.factory),lastBlock:to},update:{lastBlock:to}});
 });
 return all.length;
}
export async function reconcile(blockNumber:bigint,verifyHolders=true){
 const assets=await readOnchainRegistryAssets();
 for(const a of assets){const {marketCount,volumeTotalUsd,liquidityTotalUsd,...row}=a;void marketCount;void volumeTotalUsd;void liquidityTotalUsd;
  await prisma.asset.upsert({where:{address:a.address},create:{...row,addedAt:new Date(a.addedAt),oracleUpdatedAt:a.oracleUpdatedAt?new Date(a.oracleUpdatedAt):null},update:{status:a.status,oracle:a.oracle,decimals:a.decimals,priceUsd:a.priceUsd,oracleUpdatedAt:a.oracleUpdatedAt?new Date(a.oracleUpdatedAt):null,oracleStatus:a.oracleStatus}});
 }
 const count=await client.readContract({address:addresses.pairRegistry,abi:PairRegistryAbi,functionName:'pairCount',blockNumber});
 assert.equal(await prisma.pair.count(),Number(count),'Event reconstruction must match canonical registry count');
 const markets=[];
 for(let i=0n;i<count;i++){
  const id=await client.readContract({address:addresses.pairRegistry,abi:PairRegistryAbi,functionName:'pairIdAt',args:[i],blockNumber});
  const p=await client.readContract({address:addresses.pairRegistry,abi:PairRegistryAbi,functionName:'getPair',args:[id],blockNumber});
  const row=await prisma.pair.findUniqueOrThrow({where:{pairId:id.toLowerCase()}});
  for(const field of ['baseToken','quoteAsset','bondingCurve','creator'] as const)assert.equal(row[field],p[field].toLowerCase(),field);
  const isPrimary=await client.readContract({address:addresses.pairRegistry,abi:PairRegistryAbi,functionName:'isPrimaryPair',args:[id],blockNumber});
  const [realQuoteReserve,tokensSold,creatorFees]=await Promise.all([
   client.readContract({address:p.bondingCurve,abi:BondingCurveAbi,functionName:'realQuoteReserve',blockNumber}),
   client.readContract({address:p.bondingCurve,abi:BondingCurveAbi,functionName:'tokensSold',blockNumber}),
   client.readContract({address:p.bondingCurve,abi:BondingCurveAbi,functionName:'creatorFeesAccrued',blockNumber}),
  ]);
  await prisma.pair.update({where:{pairId:row.pairId},data:{status:statuses[p.status],ammPool:p.ammPool===zeroAddress?null:lower(p.ammPool),graduatedAt:p.graduatedAt?new Date(Number(p.graduatedAt)*1000):null,isPrimary,realQuoteReserve:realQuoteReserve.toString(),tokensSold:tokensSold.toString()}});
  markets.push({pairId:id,token:p.baseToken,curve:p.bondingCurve,creator:p.creator,quote:p.quoteAsset,status:statuses[p.status],isPrimary,creatorFees:creatorFees.toString()});
 }
 // Every recovered holder must match balanceOf at the completed checkpoint; do not invent balances.
 const holders=verifyHolders?await prisma.holder.findMany():[];
 for(const holder of holders){const balance=await client.readContract({address:holder.tokenAddress as Address,abi:erc20Abi,functionName:'balanceOf',args:[holder.wallet as Address],blockNumber});assert.equal(holder.balance.toFixed(0),balance.toString(),`Holder mismatch ${holder.wallet}`);}
 const [creator,protocol,launchFee,secondaryPairActivationFeeUsd,launchesPaused,tradingPaused,assetRegistryPaused]=await Promise.all([
  client.readContract({address:addresses.feeManager,abi:FeeManagerAbi,functionName:'creatorFeeBps',blockNumber}),client.readContract({address:addresses.feeManager,abi:FeeManagerAbi,functionName:'protocolFeeBps',blockNumber}),client.readContract({address:addresses.feeManager,abi:FeeManagerAbi,functionName:'launchFee',blockNumber}),
  client.readContract({address:addresses.feeManager,abi:FeeManagerAbi,functionName:'secondaryPairActivationFeeUsd',blockNumber}),
  client.readContract({address:addresses.emergencyManager,abi:EmergencyManagerAbi,functionName:'launchesPaused',blockNumber}),client.readContract({address:addresses.emergencyManager,abi:EmergencyManagerAbi,functionName:'tradingPaused',blockNumber}),client.readContract({address:addresses.emergencyManager,abi:EmergencyManagerAbi,functionName:'assetRegistryPaused',blockNumber}),
 ]);
 const state={creatorFeeBps:Number(creator),protocolFeeBps:Number(protocol),launchFee:launchFee.toString(),secondaryPairActivationFeeUsd:secondaryPairActivationFeeUsd.toString(),launchesPaused,tradingPaused,assetRegistryPaused};
 await prisma.protocolState.upsert({where:{id:1},create:{id:1,...state},update:state});
 await refreshOracles(addresses.oracleAdapter);await refreshPairs();
 return {chainId:46630,block:blockNumber.toString(),factory:addresses.factory,markets,assets,holdersVerified:holders.length,tokens:await prisma.token.count(),trades:await prisma.trade.count(),positions:await prisma.position.count()};
}
export async function recover(verifyHolders=true){
 assert.equal(CHAIN_ID,46630);assert.equal(await client.getChainId(),46630);
 assert.equal(new URL(nativeDatabaseUrl()).pathname,'/pairfi_native_46630');
 const state=await prisma.indexerState.findUnique({where:{id:1}});
 if(state){assert.equal(state.chainId,46630);assert.equal(state.factory,lower(addresses.factory));}
 await ensureNarratives();
 for(const a of await readOnchainRegistryAssets()){
  const {marketCount,volumeTotalUsd,liquidityTotalUsd,...row}=a;void marketCount;void volumeTotalUsd;void liquidityTotalUsd;
  await prisma.asset.upsert({where:{address:a.address},create:{...row,addedAt:new Date(a.addedAt),oracleUpdatedAt:a.oracleUpdatedAt?new Date(a.oracleUpdatedAt):null},update:{}});
 }
 let from=(state?.lastBlock??START_BLOCK-1n)+1n;
 const target=(await client.getBlockNumber({cacheTime:0}))-20n;
 let ctx=await loadContext(addresses);let batch=100000n;
 while(from<=target){
  const to=from+batch-1n<target?from+batch-1n:target;
  try{const count=await ingest(ctx,from,to);console.log(JSON.stringify({from:from.toString(),to:to.toString(),target:target.toString(),logs:count}));from=to+1n;}
  catch(err){ctx=await loadContext(addresses);if(batch>1000n){batch/=2n;console.warn('Retrying smaller atomic batch');continue;}throw err;}
 }
 return reconcile(target,verifyHolders);
}
if(process.env.PAIRFI_NATIVE_RECOVERY_ONCE==='1'){
 recover().then(async(result)=>{
  const roles={primary:await onChainRoles('0xa97f3C59867a243E87A1Fd1D0Dbdf55F08d98BA5'),backup:await onChainRoles('0xC7309307ad2627EC1cb03b399B2c29F2BDdA2fB1')};
  writeFileSync(process.env.PAIRFI_NATIVE_EVIDENCE??'/var/lib/pairfi-native/reconstruction.json',JSON.stringify({...result,roles},null,2));
  console.log(JSON.stringify({complete:true,markets:result.markets.length,holders:result.holdersVerified,trades:result.trades}));await prisma.$disconnect();
 }).catch(err=>{console.error(err instanceof Error?err.message:'Recovery failed');process.exitCode=1;});
}
