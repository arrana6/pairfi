"use client";

import { useEffect } from "react";
import Link from "next/link";
import { MobileNav, SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";

export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <>
      <SiteHeader />
      <main id="content" tabIndex={-1} className="mx-auto flex w-full min-w-0 max-w-[1400px] flex-1 flex-col px-4 py-10">
        <div className="pf-terminal mx-auto flex max-w-lg flex-col items-center justify-center gap-3 text-center">
          <p className="pf-t-micro font-medium uppercase tracking-[0.14em] text-pf-fg-3">DEXOMO</p>
          <h1 className="text-lg font-medium text-pf-fg-1">This page failed to load</h1>
          <p className="pf-t-sm text-pf-fg-2">DEXOMO did not replace the failure with placeholder prices or liquidity.</p>
          {error.digest ? <p className="pf-t-xs text-pf-fg-3">Reference {error.digest}</p> : null}
          <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
            <button type="button" onClick={() => retry()} className="inline-flex h-11 items-center border border-pf-line-strong px-3 pf-t-sm text-pf-fg-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70">
              Try again
            </button>
            <Link href="/" className="inline-flex h-11 items-center border border-pf-line px-3 pf-t-sm text-pf-fg-2">
              Back to Terminal
            </Link>
          </div>
        </div>
      </main>
      <SiteFooter />
      <MobileNav />
    </>
  );
}
