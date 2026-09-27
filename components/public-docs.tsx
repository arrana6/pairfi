"use client";

import Link from "next/link";
import { useReadContracts } from "wagmi";
import { formatUnits } from "viem";
import { FeeManagerAbi } from "@/lib/abis";
import { addresses } from "@/lib/chain/addresses";
import { activeChain } from "@/lib/chain/config";
import { useAssets, useConfig } from "@/hooks/use-api";
import { ExplorerLink } from "@/components/explorer-link";
import { formatBps, formatUsd } from "@/lib/format";

const SECTIONS = [
  ["about", "What is PairFi?"], ["markets", "How markets work"], ["launch", "Launch a token"],
  ["trading", "Buy and sell"], ["bonding-curves", "Bonding curve & graduation"], ["fees", "PairFi fees"],
  ["quotes", "Supported quote assets"], ["discovery", "Robinhood discovery"], ["venues", "Uniswap V4 / V2"],
  ["wallet", "Wallet & account"], ["contracts", "Contracts & explorers"], ["faq", "FAQ"], ["risks", "Risks & important information"],
];

export function PublicDocs() {
  const { data: config } = useConfig();
  const { data: quotes, isError: quoteError, isLoading: quoteLoading } = useAssets("ACTIVE", { source: "registry" });
  const { data: fees } = useReadContracts({ contracts: [
    { address: addresses.feeManager, abi: FeeManagerAbi, functionName: "launchFee", chainId: activeChain.id },
    { address: addresses.feeManager, abi: FeeManagerAbi, functionName: "getTradingFee", chainId: activeChain.id },
    { address: addresses.feeManager, abi: FeeManagerAbi, functionName: "secondaryPairActivationFeeUsd", chainId: activeChain.id },
  ] });
  const secondaryFee = fees?.[2]?.result as bigint | undefined;
  const launchFee = fees?.[0]?.result as bigint | undefined;
  const trading = fees?.[1]?.result as readonly [bigint, bigint, bigint] | undefined;
  const navigation = <nav aria-label="Documentation sections" className="space-y-1">{SECTIONS.map(([id, title]) => <a key={id} href={`#${id}`} className="block rounded px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">{title}</a>)}</nav>;
  return <div className="grid min-w-0 gap-8 lg:grid-cols-[220px_minmax(0,1fr)]">
    <aside className="hidden lg:block"><div className="sticky top-28">{navigation}</div></aside>
    <div className="min-w-0 max-w-3xl">
      <h1 className="text-3xl font-semibold tracking-tight">PairFi Docs</h1>
      <p className="mt-2 text-muted-foreground">A quick guide to discovering markets, launching tokens and trading.</p>
      <details className="mt-5 rounded-md border p-3 lg:hidden"><summary className="cursor-pointer text-sm font-medium">Browse sections</summary>{navigation}</details>
      <div className="mt-8 space-y-10 text-sm leading-relaxed text-muted-foreground">
        <Section id="about" title="What is PairFi?">
          <p>PairFi helps you discover Robinhood markets, launch a token and trade tokens launched through PairFi. A pair shows what one token trades against: for example, TOKEN / WETH.</p>
          <p>The current launch and trading experience uses Robinhood Chain Testnet (46630), with test assets only. External Robinhood mainnet markets are available for discovery.</p>
        </Section>
        <Section id="markets" title="How PairFi markets work">
          <p><strong className="text-foreground">PairFi-native markets</strong> are launched through PairFi. They have Buy and Sell controls, a bonding curve and a graduation target. Creators receive the creator share of trading fees. Eligible tokens can add secondary pairs where supported.</p>
          <p><strong className="text-foreground">External Robinhood markets</strong> are discovered on supported venues. V1 shows their prices, charts and recent trades. PairFi does not execute Buy or Sell transactions for these external markets.</p>
          <p>A token is an asset. A pair is a relationship between two assets. A pool is a particular market for that pair. Several genuine pools can share a pair; open Other Pools to inspect them. Tokens with identical symbols can still have different contracts.</p>
        </Section>
        <Section id="launch" title="How to launch a token">
          <ol className="list-decimal space-y-2 pl-5"><li>Enter a name, symbol and optional logo. Supply is fixed by the current launch settings.</li><li>Choose an approved quote asset in Pair and check the fees and graduation target.</li><li>Review the token, supply, quote, fees and wallet.</li><li>Choose Launch Token and confirm the transaction in your wallet.</li><li>After confirmation and indexing, your token market becomes available.</li></ol>
          <p>The review screen shows the current launch fee. Your wallet shows gas before you sign. A quote with an unavailable price feed cannot be used until the feed recovers.</p>
          <Link href="/launch" className="text-primary">Open Launch →</Link>
        </Section>
        <Section id="trading" title="How to buy and sell">
          <p>Open a PairFi-native market, connect your wallet and select Buy or Sell. Enter an amount, review the quote and slippage, then confirm in your wallet. A token approval may be needed before a trade.</p>
          <p>Buying exchanges the quote asset for the token. Selling exchanges the token for the quote asset. The price changes as trades move along the bonding curve; the displayed price is not a guaranteed execution price.</p>
          <p>After graduation, supported native markets trade through their configured pool. If a market shows trading unavailable, PairFi cannot execute that route yet. External discovery pages do not have an execution panel.</p>
        </Section>
        <Section id="bonding-curves" title="Bonding curve & graduation">
          <p>The bonding curve sets the token price from its reserves. Buys generally move the price up; sells move it down. The progress indicator shows how much quote reserve has been collected toward graduation.</p>
          <p id="graduation">At the target, curve trading stops while the market graduates. Remaining tokens and collected quote become pool liquidity. Graduation principal is locked by the contracts. Current 46630 deployment uses a test V2-style AMM; mainnet PairFi V4 deployment is planned.</p>
        </Section>
        <Section id="fees" title="PairFi fees">
          <p>These values are read from the current {activeChain.name} contracts. Network gas is separate.</p>
          <dl className="grid grid-cols-2 gap-3 rounded-md border p-4"><dt>Launch fee</dt><dd>{launchFee == null ? "Unavailable" : launchFee === 0n ? "Free (gas only)" : `${formatUnits(launchFee, 18)} ETH`}</dd><dt>Curve trading fee</dt><dd>{trading ? formatBps(trading[0]) : "Unavailable"}</dd><dt>Creator share per trade</dt><dd>{trading ? formatBps(trading[1]) : "Unavailable"}</dd><dt>Protocol share per trade</dt><dd>{trading ? formatBps(trading[2]) : "Unavailable"}</dd><dt>Secondary-pair activation</dt><dd>{secondaryFee != null ? `${formatUsd(formatUnits(secondaryFee, 18))} equivalent` : "Shown in the activation review"}</dd></dl>
          <p>The creator and protocol shares make up the total curve trading fee. After graduation, the pool’s fee applies. External pool fees appear in the Pool tab.</p>
        </Section>
        <Section id="quotes" title="Supported quote assets">
          <p>Only currently ACTIVE assets from the native registry appear below and in Launch. Approval on testnet does not imply mainnet support.</p>
          {quoteError ? <p>Quote assets are temporarily unavailable.</p> : quoteLoading ? <p>Loading approved quotes…</p> : <ul className="space-y-3">{quotes?.assets.map(a => <li key={a.address} className="flex flex-wrap items-center gap-2"><strong className="text-foreground">{a.symbol}</strong><span>{a.name}</span><ExplorerLink value={a.address} kind="token" chainId={a.chainId}/></li>)}{quotes?.assets.length === 0 && <li>No active quote assets are currently available.</li>}</ul>}
        </Section>
        <Section id="discovery" title="Robinhood Chain discovery">
          <p>PairFi discovers tradeable markets on currently supported Robinhood venues: Uniswap V4, Uniswap V2 and PairFi-native markets. Deploying an ERC-20 alone does not guarantee a listing; there must be a supported, discoverable market.</p>
          <p>The homepage groups genuine pools by token addresses, with native pairs first on All. Missing values appear as —. Partial history means older or uninterrupted data is not yet available. No recent trades means there are no trades in the available recent history.</p>
          <p>TradingView Lightweight Charts displays the charts. PairFi supplies its own indexed Robinhood prices and OHLCV data; TradingView does not supply PairFi’s market data.</p>
        </Section>
        <Section id="venues" title="Uniswap V4 and V2 discovery">
          <p>V2 pools have a pair contract address. V4 pools are identified by a Pool ID inside a shared PoolManager; an individual V4 pool need not have its own pair contract. Pool details and alternative pools are available on the market page.</p>
          <details className="rounded-md border p-3"><summary className="cursor-pointer text-foreground">Advanced / Technical Details</summary><p className="mt-3">Fee is the pool’s trading charge. Tick spacing controls the available liquidity price steps. A hook is an optional contract that customizes pool behavior. These settings can differ between pools of the same pair.</p></details>
        </Section>
        <Section id="wallet" title="Wallet & account">
          <p>Use Sign In to open the V1 wallet flow. Google login, email login, and an embedded wallet are supported. Connect Existing Wallet is also supported for an independent external wallet. Apple is not enabled for V1. Select the network shown by PairFi and keep some test ETH for gas. Portfolio shows holdings and PairFi activity for the active wallet.</p>
          <p>If this wallet has launched PairFi tokens, Portfolio and the account menu show My Launches and Creator Dashboard. The dashboard includes creator fee balances and claims, primary-pair and graduation status, contract links, and secondary-pair management after primary graduation. Creator identity is always the on-chain wallet address; Google or email identity does not replace it.</p>
          <p>MetaMask may warn that this temporary Vercel Preview domain is unfamiliar. That is a Preview-domain limitation. PairFi does not bypass or suppress wallet security warnings.</p>
        </Section>
        <Section id="contracts" title="Contracts & explorer links">
          <h3 className="font-medium text-foreground">Robinhood Chain Testnet · 46630 · Testnet deployed</h3>
          <dl className="space-y-3">{([['Factory', 'factory'], ['Asset Registry', 'assetRegistry'], ['Pair Registry', 'pairRegistry'], ['Fee Manager', 'feeManager']] as const).map(([label,key]) => <div key={key} className="flex flex-wrap justify-between gap-2"><dt>{label}</dt><dd>{config?.chain.id === 46630 && config.addresses[key] ? <ExplorerLink value={config.addresses[key]} kind="address" chainId={46630}/> : 'Unavailable'}</dd></div>)}</dl>
          <h3 className="font-medium text-foreground">Robinhood Chain Mainnet · 4663 · Mainnet planned</h3>
          <p>PairFi contracts are not deployed on mainnet in this version. External Uniswap market discovery is live; it is separate from a PairFi deployment.</p>
        </Section>
        <Section id="faq" title="FAQ">
          <p><strong className="text-foreground">Why can’t I trade this market?</strong> External markets are discovery only. A native market may also be paused, graduating or unavailable on the connected network.</p>
          <p><strong className="text-foreground">Why are some prices or candles missing?</strong> Data can be incomplete or temporarily unavailable. PairFi displays the history it has and does not invent missing values.</p>
          <p><strong className="text-foreground">Why do two tokens have the same name?</strong> Names and symbols are not unique. Compare contract addresses before choosing a market.</p>
        </Section>
        <Section id="risks" title="Risks / important information">
          <p>Tokens are created by third parties and may lose all value. Prices can move quickly; low liquidity can cause significant slippage. A listing or active quote status is not an endorsement.</p>
          <p>Contracts, wallets and data services carry technical risks. This version has not undergone an external security review. Use test assets only. Nothing here is financial advice or a promise of returns.</p>
        </Section>
      </div>
    </div>
  </div>;
}
function Section({id,title,children}:{id:string;title:string;children:React.ReactNode}) { return <section id={id} className="scroll-mt-32 space-y-3"><h2 className="text-xl font-semibold tracking-tight text-foreground">{title}</h2>{children}</section>; }
