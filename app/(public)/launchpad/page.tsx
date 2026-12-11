import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, UnavailableState } from "@/components/terminal-ui";
import { ProductSection } from "@/components/shell/product-section";
import { SectionNav } from "@/components/shell/section-nav";
import { LAUNCHPAD_SECTIONS } from "@/lib/product/shell-nav";

export const metadata: Metadata = {
  title: "Launchpad",
  description: "DEXOMO launchpad preview. Token creation, launch details, and the creator dashboard do not deploy contracts or add liquidity.",
};

export default function LaunchpadPage() {
  return (
    <div className="pf-terminal min-w-0 space-y-6">
      <header className="max-w-2xl">
        <p className="pf-t-micro font-medium uppercase tracking-[0.14em] text-pf-fg-3">Launchpad</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-pf-fg-1">Launchpad</h1>
        <p className="mt-2 pf-t-sm text-pf-fg-2">
          UI preview for a token launch. This page does not deploy a contract, seed liquidity, or ask a wallet to sign.
        </p>
      </header>
      <SectionNav label="Launchpad sections" items={LAUNCHPAD_SECTIONS} />
      <ProductSection id="overview" title="Overview">
        <p>A launchpad record will eventually describe a token, its first market, and the creator. None of that is submitted from this shell.</p>
        <p>
          The older launch form remains at <Link href="/launch" className="text-pf-fg-1 underline">/launch</Link>. Opening it is a preserved deep link. This tab does not enable it.
        </p>
      </ProductSection>
      <ProductSection id="create" title="Token creation preview">
        <dl className="grid gap-2 sm:grid-cols-2">
          <PreviewField label="Name" value="Unknown" />
          <PreviewField label="Symbol" value="Unknown" />
          <PreviewField label="Quote asset" value="Not selected" />
          <PreviewField label="Initial liquidity" value="Not entered" />
        </dl>
        <p>Example fields only. Empty values stay empty. Nothing here is a live token.</p>
        <button type="button" disabled className="pf-t-sm inline-flex h-9 cursor-not-allowed items-center border border-pf-line px-3 text-pf-fg-3">
          Deploy token
        </button>
        <p>Deploy is disabled. No contract deployment, liquidity transaction, or signature request is wired to this button.</p>
      </ProductSection>
      <ProductSection id="details" title="Launch details">
        <UnavailableState
          compact
          title="No launch selected"
          description="Launch details stay unknown until a real launch record exists. This preview does not invent a price, supply, or liquidity figure."
        />
      </ProductSection>
      <ProductSection id="creator" title="Creator dashboard">
        <EmptyState
          compact
          title="No creator session on this page"
          description="The creator dashboard preview does not list launches or send transactions. The existing creator route is unchanged."
          action={
            <Link href="/creator" className="text-pf-fg-1 underline">
              Open /creator
            </Link>
          }
        />
      </ProductSection>
    </div>
  );
}

function PreviewField({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 border border-pf-line px-3 py-2">
      <dt className="pf-t-xs text-pf-fg-3">{label}</dt>
      <dd className="m-0 text-pf-fg-1">{value}</dd>
    </div>
  );
}
