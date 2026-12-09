import type { Metadata } from "next";

export const metadata: Metadata = { title: "Docs" };

const SECTIONS = [
  {
    id: "what-is-pairfi",
    title: "What is PairFi?",
    body: [
      "PairFi is a universal-pairing token launchpad and trading protocol. Instead of forcing every new token to trade against the chain's native asset or a single stablecoin, a creator picks a verified quote asset — BTC, ETH, USDG, a Stock Token, gold or another approved RWA — and the protocol creates the market.",
      "The pair itself is the primary object: markets are discovered, ranked and analyzed as relationships between two assets, including relative performance (token return minus quote return), correlation and narrative indices.",
    ],
  },
  {
    id: "launching",
    title: "How launching works",
    body: [
      "1. Token information — name, symbol, logo and links are stored off-chain as display metadata; the symbol is not unique on-chain, so always verify contract addresses.",
      "2. Quote asset — chosen from the on-chain Asset Registry. Only ACTIVE assets with a healthy oracle can be selected; arbitrary contract addresses are rejected by the factory.",
      "3. Configuration — the Standard Launch is protocol-owned: fixed supply, one bonding curve shape, one USD graduation target converted into quote units at launch using the oracle.",
      "4. Launch — a single transaction mints the supply, deploys a bonding curve denominated in the quote asset and registers the pair in the PairRegistry.",
    ],
  },
  {
    id: "bonding-curves",
    title: "How bonding curves work",
    body: [
      "Each market starts on a constant-product curve with virtual reserves: price = (virtualQuote + collectedQuote) / (virtualTokens − tokensSold). Early buyers pay less; price rises as supply is sold and falls when tokens are sold back.",
      "Every buy and sell quotes the exact output on-chain (quoteBuy / quoteSell), charges the protocol trading fee, and enforces a minimum output and a deadline so slippage is always bounded by the trader.",
      "The collected quote asset stays in the curve as a fully redeemable reserve until graduation.",
    ],
  },
  {
    id: "graduation",
    title: "How graduation works",
    body: [
      "When the curve has collected the graduation target (or sold its entire curve supply), trading on the curve stops and the market enters GRADUATING. Anyone can then call graduate().",
      "The LiquidityManager creates or reuses the Uniswap V2 pool for the pair, deposits the remaining token supply together with all collected quote asset at the curve's final price, and keeps the LP tokens forever. There is no function to withdraw them: the lock is enforced by the contract, not by the UI.",
      "A curve can only graduate once; the state changes before any external call so re-entry or replay cannot graduate twice.",
    ],
  },
  {
    id: "trading",
    title: "How trading works",
    body: [
      "During the curve phase the trading panel talks directly to the BondingCurve contract. After graduation it routes through the Uniswap V2 router. In both cases you see the estimated output, price impact, fee and minimum received before signing.",
      "Every transaction moves through the same lifecycle — preparing, wallet confirmation, pending, confirmed or failed — with a link to the block explorer.",
    ],
  },
  {
    id: "quote-assets",
    title: "What are quote assets?",
    body: [
      "A quote asset is any ERC-20 approved in the Asset Registry. Assets are identified by chain id and contract address, carry a type (crypto, stablecoin, Stock Token, ETF, commodity, RWA, fan token), a verification level, an oracle and a status: PENDING → ACTIVE → PAUSED / DEPRECATED.",
      "Adding an asset requires the ASSET_MANAGER role; approving it requires the RISK_MANAGER role (four-eyes). Oracle changes are reserved for the timelocked super admin.",
    ],
  },
  {
    id: "stock-tokens",
    title: "How Stock Tokens work",
    body: [
      "Stock Tokens are ERC-20s issued by a third party that provide economic exposure to underlying securities. PairFi composes with the canonical Stock Token contracts and never mints, issues or wraps them.",
      "Reference USD prices come from the on-chain Chainlink feed, which is multiplier-adjusted for corporate actions such as splits. PairFi never changes balances or applies its own multiplier.",
      "Availability and trading of certain assets may be restricted by jurisdiction. Use the term Stock Token; PairFi does not offer shares.",
    ],
  },
  {
    id: "fees",
    title: "Fees",
    body: [
      "Bonding-curve trades pay a fee split between the market creator and the protocol treasury. The FeeManager contract caps the total at 3% and the launch fee at 0.5 ETH; the admin GUI validates the same limits, but the contract is the final authority.",
      "After graduation, trades pay the Uniswap V2 pool fee (0.30%) to liquidity providers. Fee changes are emitted on-chain and displayed with previous and new values, the acting wallet and the transaction hash.",
    ],
  },
  {
    id: "liquidity",
    title: "Liquidity",
    body: [
      "Curve liquidity equals the redeemable quote reserve. Graduated liquidity is the pool TVL. Graduation liquidity is permanently locked; additional LPs can add or remove their own liquidity on Uniswap.",
    ],
  },
  {
    id: "trading-modes",
    title: "Trading modes",
    body: [
      "Manual trading is the Buy / Sell panel on a pair page. You approve and sign every transaction in your wallet. Trading Agent and Auto Pilot, under DEXOMO foundations, are paper simulations in this release. They share risk checks and a virtual ledger. They do not broadcast transactions.",
      "Auto Pilot can only be pointed at a predefined strategy. It does not snipe new launches, borrow, or use leverage. Live autonomous trading flags default off and the server refuses live execution even if a flag is turned on, because no broadcaster is wired.",
      "Paper activity is labeled as a simulation. A paper: reference is not a transaction hash. Consent placeholders are not final legal terms. A checkbox is stored only after a verified paper-trading session submits it.",
    ],
  },
  {
    id: "risks",
    title: "Risks",
    body: [
      "Tokens launched on PairFi are created by third parties and may lose all value. Quote assets can be paused or deprecated by the protocol; when a quote asset is paused, buying on its curves is blocked while selling remains possible.",
      "Oracle prices are used for valuation only. Execution prices come from the curve or the AMM and can differ from oracle references. Analytics such as relative performance, health scores and leaderboards are indexer estimates, not guarantees.",
      "This software has not yet undergone an external security review; use testnet assets only until it has.",
    ],
  },
  {
    id: "contracts",
    title: "Smart contracts",
    body: [
      "ProtocolAccessManager (roles), EmergencyManager (circuit breakers), AssetRegistry (quote assets), TokenFactory + PairFiToken, PairFiFactory (launch orchestration), BondingCurveFactory + BondingCurve, PairRegistry (canonical pair index and market status), LiquidityManager (Uniswap graduation + permanent lock), FeeManager, TreasuryManager, OracleAdapter.",
      "No contract exposes setMarketPrice, forceUserSell or withdrawUserLiquidity. Privileged actions are limited to pausing, registry curation, fee configuration within caps and treasury withdrawals of protocol-owned funds.",
    ],
  },
  {
    id: "api",
    title: "API",
    body: [
      "GET /api/markets · /api/markets/:pairId · /api/pairs/:id/trades · /api/pairs/:id/chart?bucket=1h · /api/pairs/:id/relative-performance?period=24h · /api/pairs/:id/holders · /api/assets · /api/assets/:address · /api/narratives · /api/categories · /api/compare · /api/leaderboard · /api/portfolio/:wallet · /api/search?q= · /api/stats · /api/config · /api/data/status · /api/trading/bootstrap · /api/trading/eligibility",
      "PAIRFI_DATA_MODE=demo uses the PairFi indexer. PAIRFI_DATA_MODE=live uses Robinhood Chain DEX APIs on the server (never in the browser). Missing live metrics are omitted, not invented.",
      "All amounts are returned as decimal strings at full precision. The database is a read-optimized mirror of chain events; when the two disagree, the chain wins.",
    ],
  },
];

export default function DocsPage() {
  return (
    <div className="grid gap-8 lg:grid-cols-[220px_1fr]">
      <nav className="hidden lg:block">
        <ul className="sticky top-20 space-y-1 text-sm">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`} className="block rounded px-2 py-1 text-muted-foreground hover:bg-muted hover:text-foreground">
                {s.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <article className="max-w-3xl space-y-10">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Documentation</h1>
          <p className="mt-2 text-muted-foreground">How PairFi launches, prices, graduates and analyzes markets — and what it deliberately does not do.</p>
        </div>
        {SECTIONS.map((s) => (
          <section key={s.id} id={s.id} className="scroll-mt-24">
            <h2 className="text-xl font-semibold tracking-tight">{s.title}</h2>
            <div className="mt-3 space-y-3 text-sm leading-relaxed text-muted-foreground">
              {s.body.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          </section>
        ))}
      </article>
    </div>
  );
}
