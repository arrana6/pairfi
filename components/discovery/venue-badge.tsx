import { Pill } from "@/components/status-badge";

export function VenueBadge({ classification, venueName }: { classification: string; venueName?: string }) {
  if (classification === "PAIRFI_NATIVE") {
    return (
      <Pill tone="green" className="uppercase">
        PAIRFI
      </Pill>
    );
  }
  if (classification === "UNISWAP_V4" || classification === "UNISWAP_V2" || venueName?.toLowerCase().includes("uniswap")) {
    return (
      <Pill tone="violet" className="uppercase">
        UNISWAP
      </Pill>
    );
  }
  return (
    <Pill tone="blue" className="uppercase">
      {venueName ?? "DEX"}
    </Pill>
  );
}
