import Link from "next/link";
import { TerminalSurface } from "@/components/terminal-ui";
import { normalizeDiscoveryAddress } from "@/lib/discovery/identity";
import { discoveryAssetHref } from "@/lib/terminal/market-ref";

export const metadata = { title: "Pair graph", robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  const normalized = normalizeDiscoveryAddress(address);
  const backHref = normalized ? discoveryAssetHref(normalized) : `/discovery/assets/${encodeURIComponent(address)}`;
  return (
    <TerminalSurface className="min-w-0">
      <div className="border border-dashed border-pf-line p-10 text-center text-sm">
        <h1>Pair Graph unavailable</h1>
        <p className="mt-2 text-sm text-muted-foreground">The graph data service is not connected.</p>
        <Link href={backHref} className="mt-4 inline-flex h-11 items-center text-sm underline-offset-2 hover:underline">
          Back to asset
        </Link>
      </div>
    </TerminalSurface>
  );
}
