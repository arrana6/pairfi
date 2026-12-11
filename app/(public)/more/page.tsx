import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, UnavailableState } from "@/components/terminal-ui";
import { ProductSection } from "@/components/shell/product-section";
import { SectionNav } from "@/components/shell/section-nav";
import { ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID, activeChain } from "@/lib/chain/config";
import { MORE_SECTIONS } from "@/lib/product/shell-nav";

export const metadata: Metadata = {
  title: "More",
  description: "DEXOMO settings, documentation, risk disclosures, network details, and support.",
};

export default function MorePage() {
  return (
    <div className="pf-terminal min-w-0 space-y-6">
      <header className="max-w-2xl">
        <p className="pf-t-micro font-medium uppercase tracking-[0.14em] text-pf-fg-3">More</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-pf-fg-1">More</h1>
        <p className="mt-2 pf-t-sm text-pf-fg-2">Settings, documentation, risk, network details, and support. Documentation also stays at /docs.</p>
      </header>
      <SectionNav label="More sections" items={MORE_SECTIONS} />
      <ProductSection id="settings" title="Settings">
        <EmptyState compact title="No settings stored" description="This shell does not save a theme, a default chain, or a trading preference in the browser." />
      </ProductSection>
      <ProductSection id="docs" title="Documentation">
        <p>
          <Link href="/docs" className="text-pf-fg-1 underline">
            Open Docs
          </Link>
          . The /docs route is unchanged.
        </p>
      </ProductSection>
      <ProductSection id="risk" title="Risk disclosures">
        <p>DEXOMO does not issue Stock Tokens or quote assets. Nothing on this site is financial advice or a promise of returns.</p>
        <p>
          <Link href="/docs#risks" className="text-pf-fg-1 underline">
            Read the risk section
          </Link>
        </p>
      </ProductSection>
      <ProductSection id="network" title="Network details">
        <p>These are dataset identities. Choosing a page does not switch the connected wallet.</p>
        <dl className="grid gap-2">
          <NetworkRow
            label="Terminal discovery"
            chainId={ROBINHOOD_CHAIN_ID}
            detail="Robinhood Chain. Indexed historical market data. Not a claim of verified live liquidity."
          />
          <NetworkRow
            label="DEXOMO native markets"
            chainId={ROBINHOOD_TESTNET_CHAIN_ID}
            detail="Robinhood Chain Testnet. Launchpad and native market records. Native 46630 is a real chain id, not a second copy of Terminal."
          />
          <NetworkRow label="Configured app chain" chainId={activeChain.id} detail={`${activeChain.name}. Set by this build. The shell does not rewrite it.`} />
        </dl>
      </ProductSection>
      <ProductSection id="support" title="Support">
        <UnavailableState compact title="Support is not configured" description="There is no support inbox or status page wired in this shell." />
      </ProductSection>
    </div>
  );
}

function NetworkRow({ label, chainId, detail }: { label: string; chainId: number; detail: string }) {
  return (
    <div className="min-w-0 border border-pf-line px-3 py-2">
      <dt className="text-pf-fg-1">
        {label} · {chainId}
      </dt>
      <dd className="m-0 mt-1 pf-t-xs text-pf-fg-3">{detail}</dd>
    </div>
  );
}
