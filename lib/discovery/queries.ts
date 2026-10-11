import * as local from "./queries-local";
import { oracleConfigured, oracleRead } from "./remote";
export { asMarket, maps, volume24h, getPairGraph, getPairPassport, getMarketPassport } from "./queries-local";
const query = (values:Record<string,unknown>) => new URLSearchParams(Object.entries(values).filter(([,v])=>v!==null&&v!==undefined).map(([k,v])=>[k,String(v)])).toString();
const marketPath=(chainId:number,venueId:string,poolId:string)=>`markets/${chainId}/${encodeURIComponent(venueId)}/${encodeURIComponent(poolId)}`;
async function readDiscovery<T>(path: string, localRead: () => Promise<T>): Promise<T> {
  if (process.env.VERCEL === "1" || oracleConfigured()) return oracleRead<T>(path);
  return localRead();
}
export async function listDiscoveryMarkets(params:Parameters<typeof local.listDiscoveryMarkets>[0]):Promise<Awaited<ReturnType<typeof local.listDiscoveryMarkets>>> {
  return readDiscovery(`markets?${query({...params,new:params.neu?1:undefined})}`, () => local.listDiscoveryMarkets(params));
}
export async function getDiscoveryMarket(...args:Parameters<typeof local.getDiscoveryMarket>):Promise<Awaited<ReturnType<typeof local.getDiscoveryMarket>>> {
  return readDiscovery(marketPath(...args), () => local.getDiscoveryMarket(...args));
}
export async function getDiscoverySwaps(...args:Parameters<typeof local.getDiscoverySwaps>):Promise<Awaited<ReturnType<typeof local.getDiscoverySwaps>>> {
  return readDiscovery(`${marketPath(args[0],args[1],args[2])}/swaps?${query({cursor:args[3],limit:args[4]})}`, () => local.getDiscoverySwaps(...args));
}
export async function getDiscoveryCandles(...args:Parameters<typeof local.getDiscoveryCandles>):Promise<Awaited<ReturnType<typeof local.getDiscoveryCandles>>> {
  return readDiscovery(`${marketPath(args[0],args[1],args[2])}/candles?${query({interval:args[3],limit:args[4]})}`, () => local.getDiscoveryCandles(...args));
}
export async function getDiscoveryAsset(...args:Parameters<typeof local.getDiscoveryAsset>):Promise<Awaited<ReturnType<typeof local.getDiscoveryAsset>>> {
  return readDiscovery(`assets/${encodeURIComponent(args[1])}`, () => local.getDiscoveryAsset(...args));
}
export async function searchDiscoveryApi(...args:Parameters<typeof local.searchDiscoveryApi>):Promise<Awaited<ReturnType<typeof local.searchDiscoveryApi>>> {
  return readDiscovery(`search?${query({q:args[0]})}`, () => local.searchDiscoveryApi(...args));
}
export async function discoveryStatus():Promise<Awaited<ReturnType<typeof local.discoveryStatus>>> {
  return readDiscovery("status", () => local.discoveryStatus());
}
