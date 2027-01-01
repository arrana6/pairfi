import Link from "next/link";
import { TERMINAL_HOME_HREF } from "@/components/terminal-ui/market-source";

export function MarketRecoveryNav() {
  return (
    <nav className="mb-3 flex flex-wrap items-center gap-3 pf-t-xs" aria-label="Market navigation">
      <Link href={TERMINAL_HOME_HREF} className="text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
        ← Terminal
      </Link>
      <Link href="/discovery" className="text-pf-fg-2 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
        Screener
      </Link>
    </nav>
  );
}
