import type { Metadata } from "next";
import { TradingDesk } from "@/components/trading/trading-desk";

export const metadata: Metadata = { title: "Auto Pilot" };

export default function AutoPilotPage() {
  return <TradingDesk mode="autopilot" />;
}
