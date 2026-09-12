import type { Metadata } from "next";
import { LaunchWizard } from "@/components/launch-wizard";
import { LaunchProcess } from "@/components/launch-process";
import { PairExamples } from "@/components/pair-examples";

export const metadata: Metadata = { title: "Launch a pair" };

export default function LaunchPage() {
  return (
    <div className="space-y-6">
      <div>
        <p className="kicker">Create a market</p>
        <h1 className="text-2xl font-semibold tracking-tight">Launch a pair</h1>
        <p className="text-sm text-muted-foreground">
          Create a token, choose a verified quote asset, then preview TOKEN / QUOTE before the factory transaction.
          Quote selection is the identity of the market.
        </p>
      </div>
      <LaunchProcess />
      <p className="text-xs text-muted-foreground">
        The wizard below still uses the existing Asset Registry and factory flow. This page only frames the steps — it does
        not change on-chain behavior or invent quote assets.
      </p>
      <LaunchWizard />
      <PairExamples />
    </div>
  );
}
