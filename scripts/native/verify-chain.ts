/** Read-only acceptance against the committed 46630 deployment. */
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync } from 'node:fs';
import { erc20Abi, type Address } from 'viem';
import { appPublicClient } from '@/lib/chain/public-client.server';
import { requireDeploymentFile } from '@/lib/chain/deployment.server';
import { AssetRegistryAbi, OracleAdapterAbi } from '@/lib/abis';
import { onChainRoles } from '@/lib/admin/authority.server';
async function main(){
 const client=appPublicClient();assert.equal(await client.getChainId(),46630);
 const d=requireDeploymentFile(46630);const blockNumber=await client.getBlockNumber({cacheTime:0});
 const assets=JSON.parse(readFileSync('contracts/deployments/46630.test-assets.json','utf8')) as {symbol:string;token:Address;feed:Address}[];
 const result=[];
 for(const a of assets){
  const [decimals,active,healthy,price]=await Promise.all([
   client.readContract({address:a.token,abi:erc20Abi,functionName:'decimals',blockNumber}),
   client.readContract({address:d.assetRegistry!,abi:AssetRegistryAbi,functionName:'isActiveQuote',args:[a.token],blockNumber}),
   client.readContract({address:d.oracleAdapter!,abi:OracleAdapterAbi,functionName:'isHealthy',args:[a.token],blockNumber}),
   client.readContract({address:d.oracleAdapter!,abi:OracleAdapterAbi,functionName:'getPriceUsd',args:[a.token],blockNumber}),
  ]);
  assert.equal(decimals,a.symbol==='WETH'?18:6);assert.equal(active,true);assert.equal(healthy,true);
  result.push({...a,decimals,active,healthy,launchEligible:active&&healthy,priceUsdRaw:price[0].toString()});
 }
 const primary=await onChainRoles('0xa97f3C59867a243E87A1Fd1D0Dbdf55F08d98BA5');const backup=await onChainRoles('0xC7309307ad2627EC1cb03b399B2c29F2BDdA2fB1');
 assert.equal(primary.DEFAULT_ADMIN_ROLE,true);assert.equal(backup.DEFAULT_ADMIN_ROLE,true);
 writeFileSync('evidence/native-recovery/chain-acceptance.json',JSON.stringify({block:blockNumber.toString(),assets:result,primary,backup},null,2)+'\n');console.log('PASS WETH/USDG decimals, active quote and healthy feed; primary/backup current roles');
}
main().catch(e=>{console.error(e instanceof Error?e.message:'Chain verification failed');process.exitCode=1;});
