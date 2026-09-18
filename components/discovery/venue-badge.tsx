import { Pill } from "@/components/status-badge";
import { venueLabel } from "@/lib/discovery/graph-model";

export function VenueBadge({ classification, venueName, venueId }: { classification: string; venueName?: string; venueId?: string }) {
  const label = venueLabel({ classification, venueName, venueId });
  const tone = label === "PAIRFI" ? "green" : label.startsWith("UNISWAP") ? "violet" : "blue";
  return (
    <Pill tone={tone} className="uppercase">
      {label}
    </Pill>
  );
}
