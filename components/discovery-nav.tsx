import Link from "next/link";
import { DISCOVERY_CATEGORIES, THEME_NARRATIVES, type DiscoveryCategory } from "@/lib/product/catalog";
import { cn } from "@/lib/utils";

export function DiscoveryNav({
  items = DISCOVERY_CATEGORIES,
  className,
}: {
  items?: DiscoveryCategory[];
  className?: string;
}) {
  return (
    <nav className={cn("flex gap-1.5 overflow-x-auto pb-1", className)} aria-label="Discovery categories">
      {items.map((item) => (
        <Link
          key={item.id}
          href={item.href}
          className="shrink-0 rounded-md border bg-card px-2.5 py-1.5 text-xs hover:border-primary/40"
          title={item.blurb}
        >
          <span className="font-medium">{item.label}</span>
          <span className="ml-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">{item.kind === "registry" ? "Registry" : "Theme"}</span>
        </Link>
      ))}
    </nav>
  );
}

export function NarrativeNav({ className }: { className?: string }) {
  return <DiscoveryNav items={THEME_NARRATIVES} className={className} />;
}
