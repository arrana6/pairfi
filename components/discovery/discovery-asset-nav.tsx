import Link from "next/link";

function chip(active: boolean) {
  return `inline-flex h-11 items-center rounded-[var(--pf-radius)] border px-2.5 pf-t-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent ${active ? "border-pf-accent/50 bg-pf-ink-2 text-pf-fg-1" : "border-pf-line text-pf-fg-2 hover:border-pf-line-strong hover:text-pf-fg-1"}`;
}

export function DiscoveryAssetNav({
  address,
  active,
}: {
  address: string;
  active: "markets" | "graph";
}) {
  return (
    <nav className="flex flex-wrap items-center gap-2" aria-label="Asset sections">
      <Link href={`/discovery/assets/${address}`} className={chip(active === "markets")}>
        Markets
      </Link>
    </nav>
  );
}
