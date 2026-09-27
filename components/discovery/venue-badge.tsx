import { Pill } from "@/components/status-badge";
import { venueChipLabel } from "@/lib/discovery/graph-model";

export function VenueBadge({ classification, venueName, venueId }: { classification: string; venueName?: string; venueId?: string }) {
  const label = venueChipLabel({ classification, venueName, venueId });
  const tone = label === "PairFi" ? "green" : label.startsWith("Uniswap") ? "violet" : "blue";
  return (
    <Pill tone={tone}>
      {label}
    </Pill>
  );
}
