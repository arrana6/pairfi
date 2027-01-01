import Link from "next/link";
import { LoadingRows } from "@/components/terminal-ui";
import { TERMINAL_HOME_HREF } from "@/components/terminal-ui/market-source";

export default function DiscoveryLoading() {
  return (
    <div className="min-w-0">
      <nav className="mb-3 flex flex-wrap items-center gap-3 pf-t-xs" aria-label="Discovery navigation">
        <Link href={TERMINAL_HOME_HREF} className="text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
          ← Terminal
        </Link>
      </nav>
      <LoadingRows label="Loading Discovery" caption="Loading. No market figures are filled in while this waits." />
    </div>
  );
}
