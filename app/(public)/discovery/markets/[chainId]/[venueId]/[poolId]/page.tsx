"use client";

import { use } from "react";
import Link from "next/link";
import { useDiscoveryMarket } from "@/hooks/use-api";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { DiscoveryMarketChart } from "@/components/discovery/discovery-chart";
import { ExplorerLink } from "@/components/explorer-link";
import { Skeleton } from "@/components/ui/skeleton";
import { formatPercent, formatUsd, formatQuotePrice, formatDecimalString, shortAddress, timeAgo } from "@/lib/format";
import { mulPrice } from "@/lib/discovery/pricing";
import { feeLabel, pairIdentity, tokenAmount } from "@/lib/discovery/terminal";
import { MarketCommandCenter } from "@/components/terminal/market-command";
import { ClientTime } from "@/components/client-time";

export default function DiscoveryMarketPage({params}: {params: Promise<{chainId:string;venueId:string;poolId:string}>}) {
  const {chainId,venueId,poolId}=use(params);
  const {data,isLoading,isError,refetch}=useDiscoveryMarket(chainId,venueId,poolId);
  if(isLoading)return <Skeleton className="h-96"/>;
  if(isError||!data)return <div role="alert" className="rounded-xl border p-10 text-center">Market could not load. <button onClick={()=>void refetch()} className="text-primary">Retry</button></div>;
  const m=data.market, chain=Number(chainId), v4=venueId==='uniswap-v4';
  const symbol=m.base.symbol||shortAddress(m.base.address),quote=m.quote.symbol||shortAddress(m.quote.address);
  const related=data.relatedMarkets??[], otherPools=related.filter(r=>pairIdentity(r)===pairIdentity(m));
  const liquidity=m.liquidityUsd!=null?formatUsd(m.liquidityUsd):m.liquidityBase!=null&&m.liquidityQuote!=null?`${formatDecimalString(m.liquidityBase)} ${symbol} + ${formatDecimalString(m.liquidityQuote)} ${quote}`:"—";
  const supply=tokenAmount(m.base.totalSupply,m.base.decimals);
  const fdv=supply!=null&&m.priceUsd!=null?mulPrice(supply,m.priceUsd):null;
  const price=m.priceUsd!=null?formatUsd(m.priceUsd,false):m.priceQuote!=null?formatQuotePrice(m.priceQuote,quote):'—';
  return <div className="min-w-0 space-y-5">
    <Link href="/" className="text-xs text-primary">← Terminal</Link>
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h1 className="text-2xl font-semibold tracking-tight">{symbol} <span className="text-muted-foreground">/ {quote}</span></h1></div><p className="mt-1 text-sm text-muted-foreground">Robinhood Chain · {m.venueName}</p></div>
      <div><p className="break-all text-3xl font-semibold tabular">{price}</p><p className="mt-1 text-right text-sm text-muted-foreground">{m.change24hPct!=null?formatPercent(m.change24hPct):'—'} <span className="text-xs">24h</span></p></div>
    </header>
    <a href="#ask-pairfi" className="inline-flex min-h-10 items-center rounded-lg border px-3 py-2 text-sm text-primary">Ask PairFi about this market</a>
    <div className="flex flex-wrap gap-2 text-[11px] text-muted-foreground" role="status"><span className="rounded-full border px-2 py-1">{m.metricsCoverage==='complete'?'Live':'Partial history'}</span>{(!m.base.symbol||m.base.decimals==null)&&<span className="rounded-full border px-2 py-1">Metadata unresolved</span>}{data.swaps.length===0&&<span className="rounded-full border px-2 py-1">No recent indexed trades</span>}<span className="py-1">External market · Discovery only</span></div>
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4"><Stat label="Liquidity" value={liquidity}/><Stat label="Volume 24h" value={m.volume24hUsd!=null?formatUsd(m.volume24hUsd):m.volume24hQuote!=null?`${formatDecimalString(m.volume24hQuote)} ${quote}`:'—'}/><Stat label="Trades 24h" value={String(m.trades24h??'—')}/><Stat label="Age" value={timeAgo(m.createdAt)}/></dl>
    <Tabs defaultValue="overview" className="min-w-0">
      <TabsList aria-label="Market details" className="w-full sm:w-fit">
        <TabsTrigger value="overview">Overview</TabsTrigger><TabsTrigger value="token">Token</TabsTrigger><TabsTrigger value="pool">Pool</TabsTrigger><TabsTrigger value="other">Other Pools</TabsTrigger>
      </TabsList>
      <TabsContent value="overview" className="min-w-0 space-y-5">
    <DiscoveryMarketChart chainId={chainId} venueId={venueId} poolId={poolId} quoteSymbol={quote}/>
    <section className="min-w-0 rounded-xl border bg-card"><h2 className="p-4 text-sm font-semibold">Recent trades <span className="font-normal text-muted-foreground">· latest 25 indexed</span></h2><div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-xs"><thead className="border-y text-left text-[10px] uppercase text-muted-foreground"><tr>{['Time','Side','Price','Amount','USD value','Wallet','Tx'].map(h=><th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead><tbody>{data.swaps.length===0&&<tr><td colSpan={7} className="p-8 text-center text-muted-foreground">No trades in retained indexed history.</td></tr>}{data.swaps.map(s=>{const amount=tokenAmount(s.baseAmount,m.base.decimals);return <tr key={s.id} className="border-b last:border-0"><td className="px-3 py-3"><ClientTime date={s.timestamp}/></td><td className="px-3 font-medium">{s.side}</td><td className="px-3 tabular">{s.priceUsd!=null?formatUsd(s.priceUsd,false):formatQuotePrice(s.priceQuote,quote)}</td><td className="px-3 tabular">{amount!=null?formatDecimalString(amount):'—'} {symbol}</td><td className="px-3 tabular">{amount!=null&&s.priceUsd!=null?formatUsd(mulPrice(amount,s.priceUsd)):"—"}</td><td className="px-3">{s.trader?<ExplorerLink value={s.trader} kind="address" chainId={chain}/>:'—'}</td><td className="px-3"><ExplorerLink value={s.txHash} kind="tx" chainId={chain}/></td></tr>})}</tbody></table></div></section>
    </TabsContent><TabsContent value="token"><div className="min-w-0 rounded-xl border bg-card p-4"><h2 className="text-sm font-semibold">Token information</h2><dl className="mt-4 space-y-3 text-xs"><KV k="Name" v={m.base.name||shortAddress(m.base.address)}/><KV k="Symbol" v={symbol}/><KV k="Contract" v={<ExplorerLink value={m.base.address} kind="token" chainId={chain}/>}/><KV k="Decimals" v={m.base.decimals??'—'}/><KV k="Total supply" v={supply!=null?formatDecimalString(supply):'—'}/><KV k="Price" v={price}/>{fdv!=null&&<KV k="FDV" v={formatUsd(fdv)}/>}</dl><Link className="mt-4 inline-block text-xs text-primary" href={`/discovery/assets/${m.base.address}`}>Other token markets →</Link></div></TabsContent><TabsContent value="pool"><div className="min-w-0 rounded-xl border bg-card p-4"><h2 className="text-sm font-semibold">Pool information</h2><dl className="mt-4 space-y-3 text-xs"><KV k="Venue" v={m.venueName}/>{v4?<><KV k="Pool ID" v={<span className="break-all font-mono" title={m.poolId}>{m.poolId}</span>}/><KV k="PoolManager" v={m.poolManager?<ExplorerLink value={m.poolManager} kind="address" chainId={chain}/>:'—'}/><KV k="Fee" v={feeLabel(m.feeTier)}/><KV k="Tick spacing" v={m.tickSpacing??'—'}/><KV k="Hook" v={m.hooks&& !/^0x0{40}$/i.test(m.hooks)?<ExplorerLink value={m.hooks} kind="address" chainId={chain}/>:m.hooks?'None':'—'}/></>:<><KV k="Pair contract" v={m.poolAddress?<ExplorerLink value={m.poolAddress} kind="address" chainId={chain}/>:'—'}/><KV k="Fee" v={feeLabel(m.feeTier,m.venueId)}/></>}<KV k="Token 0" v={m.currency0?<ExplorerLink value={m.currency0} kind="token" chainId={chain}/>:'—'}/><KV k="Token 1" v={m.currency1?<ExplorerLink value={m.currency1} kind="token" chainId={chain}/>:'—'}/><KV k="Created" v={<ClientTime date={m.createdAt}/>}/><KV k="Created block" v={m.createdBlock??'—'}/><KV k="Liquidity" v={liquidity}/></dl></div></TabsContent>
    <TabsContent value="other"><section><h2 className="mb-3 text-sm font-semibold">Other pools · {symbol} / {quote}</h2><Link className="mb-3 inline-block text-xs text-primary" href={`/discovery?base=${m.base.address}&quote=${m.quote.address}`}>Browse all pools →</Link>{otherPools.length===0?<p className="text-xs text-muted-foreground">No other pools in the related result set.</p>:<div className="grid gap-2 md:grid-cols-2">{otherPools.map(r=><Link key={r.marketKey} href={`/discovery/markets/${r.chainId}/${r.venueId}/${r.poolId}`} className="min-w-0 rounded-xl border bg-card p-3 text-xs"><div className="flex justify-between gap-2"><span>{r.venueName} · {feeLabel(r.feeTier,r.venueId)}</span><span>{r.liquidityUsd!=null?formatUsd(r.liquidityUsd):'—'} liquidity</span></div><p className="mt-2 font-mono text-muted-foreground">{shortAddress(r.poolId,8)} · Tick {r.tickSpacing??'—'}</p></Link>)}</div>}</section>
    </TabsContent></Tabs>
    <MarketCommandCenter baseToken={m.base.address} quoteAsset={m.quote.address} pairId={null} discovery={{ chainId, venueId, poolId }} attachment={{ chainId: chain, venueId, poolId, pairLabel: `${symbol}/${quote}`, marketHref: `/discovery/markets/${chainId}/${venueId}/${poolId}`, researchHref: `/discovery/assets/${m.base.address}`, walletsHref: `/discovery/assets/${m.base.address}/graph` }} />
  </div>;
}
function Stat({label,value}:{label:string;value:string}) {return <div className="min-w-0 rounded-xl border bg-card px-3 py-3"><dt className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</dt><dd className="mt-1 break-words text-sm font-medium tabular">{value}</dd></div>;}
function KV({k,v}:{k:string;v:React.ReactNode}) {return <div className="flex items-start justify-between gap-4"><dt className="shrink-0 text-muted-foreground">{k}</dt><dd className="min-w-0 text-right">{v}</dd></div>;}
