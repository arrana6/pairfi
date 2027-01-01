import Link from "next/link";
import { LoadingRows, TerminalSurface } from "@/components/terminal-ui";
import { TERMINAL_HOME_HREF } from "@/components/terminal-ui/market-source";

export default function DiscoveryCompareLoading() {
  return (
    <TerminalSurface className="mx-auto w-full max-w-[var(--pf-shell-max,1400px)] px-3 py-4 md:px-4">
      <nav className="mb-3 flex flex-wrap items-center gap-3 pf-t-xs" aria-label="Compare navigation">
        <Link href={TERMINAL_HOME_HREF} className="text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
          ← Markets
        </Link>
        <Link href="/discovery" className="text-pf-fg-2 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
          Screener
        </Link>
      </nav>
      <LoadingRows rows={6} label="Loading comparison" caption="Loading. No comparison figures are filled in while this waits." />
    </TerminalSurface>
  );
}
