/* eslint-disable @typescript-eslint/no-explicit-any -- Fixtures intentionally exercise untrusted and malformed IO boundaries. */
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { usePathname, navigate } from "./navigation";
import Pairs from "@/app/(public)/pairs/page";
import Compare from "@/app/(public)/compare/page";
import Narratives from "@/app/(public)/narratives/page";
import Analytics from "@/app/(public)/analytics/page";
import Leaderboard from "@/app/(public)/leaderboard/page";
import { HomeMarkets } from "@/components/home-markets";
import { PriceChart } from "@/components/price-chart";
import { HoldersTable } from "@/components/holders-table";
import { NarrativeDetail } from "@/components/narrative-detail";
import { MarketCommandCenter } from "@/components/terminal/market-command";
import { usePairGraph, useDiscoveryMarketPassport } from "@/hooks/use-api";
const w=window as any;
const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:300_000}}});
w.requests=[];w.responses={};w.delays={};
w.navigate=navigate;w.reset=()=>{client.clear();w.requests=[];w.responses={};w.delays={};};w.refresh=()=>client.refetchQueries();
w.fetch=async (input:RequestInfo|URL, init?:RequestInit)=>{
 const path=String(input);w.requests.push(path);
 if(init?.signal?.aborted)throw new DOMException("Aborted","AbortError");
 const match=Object.keys(w.responses).sort((a,b)=>b.length-a.length).find(k=>path.startsWith(k));
 const fixture=structuredClone(w.responses[match??""]??{status:503,body:{code:"UPSTREAM_UNAVAILABLE"}});
 if(w.delays[match??""])await new Promise(r=>setTimeout(r,w.delays[match??""]));
 if(init?.signal?.aborted)throw new DOMException("Aborted","AbortError");
 return new Response(JSON.stringify(fixture.body),{status:fixture.status??200,headers:{"Content-Type":"application/json"}});
};
function Disabled(){usePairGraph("0xabc");useDiscoveryMarketPassport("4663","v4","0x123");return <MarketCommandCenter baseToken={null} quoteAsset={null} pairId={null} discovery={{chainId:"4663",venueId:"v4",poolId:"0x123"}} />;}
function App(){const path=usePathname();return <QueryClientProvider client={client}><main className="mx-auto max-w-6xl p-4">{path==="/pairs"?<Pairs/>:path==="/compare"?<Compare/>:path==="/narratives"?<Narratives/>:path==="/analytics"?<Analytics/>:path==="/leaderboard"?<Leaderboard/>:path==="/markets"?<HomeMarkets/>:path==="/chart"?<PriceChart pairId="A" quoteSymbol="USD"/>:path==="/holders"?<HoldersTable pairId="A" symbol="TOKEN"/>:path==="/narratives/ai"?<NarrativeDetail slug="ai" name="AI" description="Fixture theme"/>:<Disabled/>}</main></QueryClientProvider>;}
createRoot(document.getElementById("root")!).render(<App/>);
