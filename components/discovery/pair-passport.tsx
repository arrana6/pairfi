import type { MarketPassport } from "@/lib/discovery/passport";
export function PairPassport(_props: { passport: MarketPassport; compact?: boolean }) {
  void _props;
  return <p>Pair Passport unavailable until its data service is connected.</p>;
}
