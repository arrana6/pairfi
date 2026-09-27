import Link from "next/link";

function chip(active: boolean) {
  return `rounded-md border px-2.5 py-1.5 text-xs ${active ? "bg-white/5 border-primary/40" : "bg-card hover:border-primary/40"}`;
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
