import type { Metadata } from "next";
import { LaunchWizard } from "@/components/launch-wizard";

export const metadata: Metadata = { title: "Launch a market" };

export default function LaunchPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Launch a market</h1>
        <p className="text-sm text-muted-foreground">Create a token, choose a verified quote asset, and open a bonding-curve market in one transaction.</p>
      </div>
      <LaunchWizard />
    </div>
  );
}
