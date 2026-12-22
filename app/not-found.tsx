import type { Metadata } from "next";
import Link from "next/link";
import { MobileNav, SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";

export const metadata: Metadata = {
  title: "Page not found",
  description: "This address is not a DEXOMO route.",
};

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main id="content" tabIndex={-1} className="mx-auto w-full min-w-0 max-w-[1400px] flex-1 px-4 py-10">
        <div className="pf-terminal mx-auto max-w-lg border border-pf-line bg-pf-ink-1 px-4 py-8 text-center">
          <h1 className="text-lg font-medium text-pf-fg-1">Page not found</h1>
          <p className="mt-2 pf-t-sm text-pf-fg-2">This address is not a DEXOMO route. Nothing was filled in to stand in for it.</p>
          <Link href="/" className="mt-4 inline-flex h-11 items-center border border-pf-line-strong px-3 pf-t-sm text-pf-fg-1">
            Back to Terminal
          </Link>
        </div>
      </main>
      <SiteFooter />
      <MobileNav />
    </>
  );
}
