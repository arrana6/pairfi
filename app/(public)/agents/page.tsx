import type { Metadata } from "next";
import { AgentsDirectory } from "@/components/agents/agents-directory";

export const metadata: Metadata = {
  title: "Agents",
  description: "PairFi agents for discovery, research, and market preparation. Trade Copilot and Autonomous Trader are not available in V1.",
};

export default function AgentsPage() {
  return <AgentsDirectory />;
}
