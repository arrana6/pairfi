import type { Metadata } from "next";
import { Suspense } from "react";
import { LaunchWizard } from "@/components/launch-wizard";

export const metadata: Metadata = { title: "Launch a token" };

export default function LaunchPage() {
  return (
    <div className="space-y-6">
      <div>
        <p className="kicker">Create a market</p>
        <h1 className="text-2xl font-semibold tracking-tight">Launch a token</h1>
        <p className="text-sm text-muted-foreground">
          Enter token details, choose a quote asset, then review. Hosted Preview keeps launch writes locked.
        </p>
      </div>
      <Suspense fallback={<div className="rounded-md border p-6 text-sm text-muted-foreground">Loading launch form…</div>}>
        <LaunchWizard />
      </Suspense>
    </div>
  );
}
