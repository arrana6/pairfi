import * as local from "./queries-local";
import { withSearchIdentity } from "./ca-search-integration";
import { oracleConfigured, oracleRead } from "./remote";
export { asMarket, maps, volume24h, getPairGraph, getPairPassport, getMarketPassport } from "./queries-local";
const query = (values:Record<string,unknown>) => new URLSearchParams(Object.entries(values).filter(([,v])=>v!==null&&v!==undefined).map(([k,v])=>[k,String(v)])).toString();
const marketPath=(chainId:number,venueId:string,poolId:string)=>`markets/${chainId}/${encodeURIComponent(venueId)}/${encodeURIComponent(poolId)}`;
export async function listDiscoveryMarkets(params:Parameters<typeof local.listDiscoveryMarkets>[0]):Promise<Awaited<ReturnType<typeof local.listDiscoveryMarkets>>> {
  if(oracleConfigured())return oracleRead(`markets?${query({...params,new:params.neu?1:undefined})}`);
  return local.listDiscoveryMarkets(params);
}
export async function getDiscoveryMarket(...args:Parameters<typeof local.getDiscoveryMarket>):Promise<Awaited<ReturnType<typeof local.getDiscoveryMarket>>> {
  if(oracleConfigured())return oracleRead(marketPath(...args));
  return local.getDiscoveryMarket(...args);
}
export async function getDiscoverySwaps(...args:Parameters<typeof local.getDiscoverySwaps>):Promise<Awaited<ReturnType<typeof local.getDiscoverySwaps>>> {
  if(oracleConfigured())return oracleRead(`${marketPath(args[0],args[1],args[2])}/swaps?${query({cursor:args[3],limit:args[4]})}`);
  return local.getDiscoverySwaps(...args);
}
export async function getDiscoveryCandles(...args:Parameters<typeof local.getDiscoveryCandles>):Promise<Awaited<ReturnType<typeof local.getDiscoveryCandles>>> {
  if(oracleConfigured())return oracleRead(`${marketPath(args[0],args[1],args[2])}/candles?${query({interval:args[3],limit:args[4]})}`);
  return local.getDiscoveryCandles(...args);
}
export async function getDiscoveryAsset(...args:Parameters<typeof local.getDiscoveryAsset>):Promise<Awaited<ReturnType<typeof local.getDiscoveryAsset>>> {
  if(oracleConfigured())return oracleRead(`assets/${encodeURIComponent(args[1])}`);
  return local.getDiscoveryAsset(...args);
}
export async function searchDiscoveryApi(...args:Parameters<typeof local.searchDiscoveryApi>):Promise<Awaited<ReturnType<typeof local.searchDiscoveryApi>>> {
  if(oracleConfigured()){
    const remote = await oracleRead<Awaited<ReturnType<typeof local.searchDiscoveryApi>>>(`search?${query({q:args[0]})}`);
    return withSearchIdentity(String(args[0] ?? ""), args[1], remote, args[2]);
  }
  return local.searchDiscoveryApi(...args);
}
export async function discoveryStatus():Promise<Awaited<ReturnType<typeof local.discoveryStatus>>> {
  if(oracleConfigured())return oracleRead("status");
  return local.discoveryStatus();
}
