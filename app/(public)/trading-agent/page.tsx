import type { Metadata } from "next";
import { TradingDesk } from "@/components/trading/trading-desk";

export const metadata: Metadata = { title: "Trading Agent" };

export default function TradingAgentPage() {
  return <TradingDesk mode="agent" />;
}
