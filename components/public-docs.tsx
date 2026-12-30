"use client";

import Link from "next/link";
import { useReadContracts } from "wagmi";
import { formatUnits } from "viem";
import { FeeManagerAbi } from "@/lib/abis";
import { addresses, isProtocolConfigured } from "@/lib/chain/addresses";
import { activeChain } from "@/lib/chain/config";
import { useAssets, useConfig } from "@/hooks/use-api";
import { ExplorerLink } from "@/components/explorer-link";
import { formatBps, formatUsd } from "@/lib/format";

const SECTIONS = [
  ["terminal", "Terminal and this guide"],
  ["about", "What is DEXOMO?"],
  ["markets", "How DEXOMO markets work"],
  ["launch", "How to launch a token"],
  ["trading", "How to buy and sell"],
  ["bonding-curves", "Bonding curve & graduation"],
  ["fees", "DEXOMO fees"],
  ["quotes", "Supported quote assets"],
  ["wallet", "Wallet & account"],
  ["creator", "Creator dashboard"],
  ["secondary", "Secondary pairs"],
  ["contracts", "Contracts / explorer links"],
  ["faq", "FAQ"],
  ["risks", "Risks / important information"],
];

export function PublicDocs() {
  const { data: config } = useConfig();
  const { data: quotes, isError: quoteError, isLoading: quoteLoading } = useAssets("ACTIVE", { source: "registry" });
  const { data: fees } = useReadContracts({ contracts: [
    { address: addresses.feeManager, abi: FeeManagerAbi, functionName: "launchFee", chainId: activeChain.id },
    { address: addresses.feeManager, abi: FeeManagerAbi, functionName: "getTradingFee", chainId: activeChain.id },
    { address: addresses.feeManager, abi: FeeManagerAbi, functionName: "secondaryPairActivationFeeUsd", chainId: activeChain.id },
  ], query: { enabled: Boolean(config && (config.protocolConfigured ?? isProtocolConfigured) && config.chain.id === activeChain.id) } });
  const secondaryFee = fees?.[2]?.result as bigint | undefined;
  const launchFee = fees?.[0]?.result as bigint | undefined;
  const trading = fees?.[1]?.result as readonly [bigint, bigint, bigint] | undefined;
  const navigation = <nav aria-label="Documentation sections" className="space-y-1">{SECTIONS.map(([id, title]) => <a key={id} href={`#${id}`} className="block rounded px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">{title}</a>)}</nav>;
  return <div className="grid min-w-0 gap-8 lg:grid-cols-[220px_minmax(0,1fr)]">
    <aside className="hidden lg:block"><div className="sticky top-28">{navigation}</div></aside>
    <div className="min-w-0 max-w-3xl">
      <h1 className="text-3xl font-semibold tracking-tight">DEXOMO Docs</h1>
      <p className="mt-2 text-muted-foreground">A guide to the DEXOMO launchpad, native trading, bonding curves, and graduation.</p>
      <details className="mt-5 rounded-md border p-3 lg:hidden"><summary className="cursor-pointer text-sm font-medium">Browse sections</summary>{navigation}</details>
      <div className="mt-8 space-y-10 text-sm leading-relaxed text-muted-foreground">
        <Section id="terminal" title="Terminal and this guide">
          <p>DEXOMO Terminal is the home surface at /. It reads indexed Robinhood Chain (4663) Discovery markets. The preserved screener remains at /discovery. Terminal is separate from this launchpad guide.</p>
          <p>This page documents the Native Launchpad on Robinhood Chain Testnet (46630): launch, bonding curve, graduation, portfolio.</p>
          <p>Hosted trading stays locked in Preview. Pair-page writes stay off in this shell. Trade Copilot and Autopilot are not available.</p>
          <p>Discovery market rows can be empty until an operator-approved ingest runs. Empty is not the same as an outage, and this doc must not claim the catalog is populated.</p>
        </Section>
        <Section id="about" title="What is DEXOMO?">
          <p>DEXOMO V1 combines a Robinhood Chain Discovery terminal with a launchpad for DEXOMO-native tokens. A pair shows what one token trades against: for example, ABC / WETH.</p>
          <p>Native launch records use Robinhood Chain Testnet (46630), with test assets only. Terminal discovery on 4663 is read-only. This shell does not enable pair-page trading. Whole-chain coverage is not part of public V1.</p>
        </Section>
        <Section id="markets" title="How DEXOMO markets work">
          <p><strong className="text-foreground">DEXOMO-native markets</strong> are launched through DEXOMO. They have Buy and Sell controls, a bonding curve and a graduation target. Creators receive the creator share of trading fees. Eligible tokens can add secondary pairs where supported.</p>
          <p>V1 lists only markets launched through DEXOMO. Each row shows the pair, price, 24h change, liquidity, 24h volume, trades, and status: Bonding Curve, Graduating, or Graduated.</p>
          <p id="discovery">Robinhood Chain Discovery is the Terminal catalog. It is indexed historical data, not a claim of verified live liquidity. Whole-chain coverage is Coming later / post-launch and is not part of public V1.</p>
        </Section>
        <Section id="launch" title="How to launch a token">
          <ol className="list-decimal space-y-2 pl-5"><li>Enter a name, symbol and optional logo. Supply is fixed by the current launch settings.</li><li>Choose an approved quote asset in Pair and check the fees and graduation target.</li><li>Review the token, supply, quote, fees and wallet.</li><li>The preserved launch form can show Launch Token. Hosted Preview keeps that write locked, and this guide does not submit a transaction.</li><li>After a confirmed launch is indexed, the token market becomes available.</li></ol>
          <p>The review screen shows the current launch fee. Your wallet shows gas before you sign. A quote with an unavailable price feed cannot be used until the feed recovers.</p>
          <Link href="/launch" className="text-primary">Open Launch →</Link>
        </Section>
        <Section id="trading" title="How to buy and sell">
          <p>Native market pages can show Buy and Sell controls. In this shell those writes stay off. Hosted Preview also keeps trading locked. The steps below describe the preserved trade flow; they are not an invitation to sign from this release.</p>
          <p>Open a DEXOMO-native market, connect your wallet and select Buy or Sell. Enter an amount, review the quote and slippage, then confirm in your wallet. A token approval may be needed before a trade.</p>
          <p>Buying exchanges the quote asset for the token. Selling exchanges the token for the quote asset. The price changes as trades move along the bonding curve; the displayed price is not a guaranteed execution price.</p>
          <p>After graduation, the same token continues on its graduated pool. Charts keep using DEXOMO trade history from the bonding curve and then from that pool. DEXOMO does not invent missing candles.</p>
        </Section>
        <Section id="bonding-curves" title="Bonding curve & graduation">
          <p>The bonding curve sets the token price from its reserves. Buys generally move the price up; sells move it down. The progress indicator shows how much quote reserve has been collected toward graduation.</p>
          <p id="graduation">At the target, the market shows Graduating and curve buying stops until graduation is finalized. Remaining tokens and collected quote become pool liquidity. Graduation principal is locked by the contracts. The market page stays on the same token after graduation.</p>
        </Section>
        <Section id="fees" title="DEXOMO fees">
          <p>These values are read from the current {activeChain.name} contracts. Network gas is separate.</p>
          <dl className="grid grid-cols-2 gap-3 rounded-md border p-4"><dt>Launch fee</dt><dd>{launchFee == null ? "Unavailable" : launchFee === 0n ? "Free (gas only)" : `${formatUnits(launchFee, 18)} ETH`}</dd><dt>Curve trading fee</dt><dd>{trading ? formatBps(trading[0]) : "Unavailable"}</dd><dt>Creator share per trade</dt><dd>{trading ? formatBps(trading[1]) : "Unavailable"}</dd><dt>Protocol share per trade</dt><dd>{trading ? formatBps(trading[2]) : "Unavailable"}</dd><dt>Secondary-pair activation</dt><dd>{secondaryFee != null ? `${formatUsd(formatUnits(secondaryFee, 18))} equivalent` : "Shown in the activation review"}</dd></dl>
          <p>The creator and protocol shares make up the total curve trading fee. After graduation, the pool’s fee applies. Fee details stay on the market page.</p>
        </Section>
        <Section id="quotes" title="Supported quote assets">
          <p>Only currently ACTIVE assets from the native registry appear below and in Launch. Approval on testnet does not imply mainnet support.</p>
          {quoteError ? <p>Quote assets are temporarily unavailable.</p> : quoteLoading ? <p>Loading approved quotes…</p> : <ul className="space-y-3">{quotes?.assets.map(a => <li key={a.address} className="flex flex-wrap items-center gap-2"><strong className="text-foreground">{a.symbol}</strong><span>{a.name}</span><ExplorerLink value={a.address} kind="token" chainId={a.chainId}/></li>)}{quotes?.assets.length === 0 && <li>No active quote assets are currently available.</li>}</ul>}
        </Section>
        <Section id="wallet" title="Wallet & account">
          <p>Use Sign In to open the V1 wallet flow. Google login, email login, and an embedded wallet are supported. Connect Existing Wallet is also supported for an independent external wallet. Apple is not enabled for V1. Select the network shown by DEXOMO and keep some test ETH for gas. Portfolio shows holdings and DEXOMO activity for the active wallet.</p>
          <p>If this wallet has launched DEXOMO tokens, Portfolio and the account menu show My Launches and Creator Dashboard. The dashboard includes creator fee balances and claims, primary-pair and graduation status, contract links, and secondary-pair management after primary graduation. Creator identity is always the on-chain wallet address; Google or email identity does not replace it.</p>
          <p>MetaMask may warn that this temporary Vercel Preview domain is unfamiliar. That is a Preview-domain limitation. DEXOMO does not bypass or suppress wallet security warnings.</p>
          <p>TradingView Lightweight Charts displays DEXOMO charts. DEXOMO supplies its own prices and OHLCV from indexed buys and sells. TradingView does not supply DEXOMO’s market data. Partial history means the indexed window is incomplete. DEXOMO does not invent missing candles.</p>
        </Section>
        <Section id="creator" title="Creator dashboard">
          <p>Creator tools follow the wallet that launched the token. Google or email login does not replace that wallet. If this wallet has launched tokens, Portfolio and the account menu show My Launches and Creator Dashboard. Creator is not a top-level navigation item.</p>
          <p>The dashboard shows your launches, creator fee balance, claim state, primary market status, graduation progress, and contract links. Claiming fees is a wallet transaction. This guide does not send that transaction.</p>
        </Section>
        <Section id="secondary" title="Secondary pairs">
          <p id="venues">A secondary pair uses the same token contract and does not mint more supply. It is available after primary pair graduation. Until then, the creator dashboard says the secondary pair is not available yet.</p>
          <p>A graduated DEXOMO market keeps the same token contract. Chart, trades, and the market page continue from the graduated pool. Robinhood Chain Discovery is the Terminal catalog of indexed Uniswap pools. Whole-chain coverage is coming later and is not active V1 functionality.</p>
        </Section>
        <Section id="contracts" title="Contracts / explorer links">
          <h3 className="font-medium text-foreground">Robinhood Chain Testnet · 46630 · Testnet deployed</h3>
          <dl className="space-y-3">{([['Factory', 'factory'], ['Asset Registry', 'assetRegistry'], ['Pair Registry', 'pairRegistry'], ['Fee Manager', 'feeManager']] as const).map(([label,key]) => <div key={key} className="flex flex-wrap justify-between gap-2"><dt>{label}</dt><dd>{config?.chain.id === 46630 && config.addresses[key] ? <ExplorerLink value={config.addresses[key]} kind="address" chainId={46630}/> : 'Unavailable'}</dd></div>)}</dl>
          <h3 className="font-medium text-foreground">Robinhood Chain Mainnet · 4663 · Mainnet planned</h3>
          <p>DEXOMO contracts are not deployed on mainnet in this version. Terminal reads indexed Robinhood Chain Discovery markets. Whole-chain coverage is Coming later / post-launch.</p>
        </Section>
        <Section id="faq" title="FAQ">
          <p><strong className="text-foreground">Why can’t I trade this market?</strong> This shell keeps pair-page writes off. Hosted Preview also keeps trading locked. A preserved native market may also be paused, graduating, on the wrong network, or waiting for a connected wallet.</p>
          <p><strong className="text-foreground">Why are some prices or candles missing?</strong> Data can be incomplete or temporarily unavailable. DEXOMO displays the history it has and does not invent missing values.</p>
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
