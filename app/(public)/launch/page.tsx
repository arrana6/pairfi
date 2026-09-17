import type { Metadata } from "next";
import { Suspense } from "react";
import { LaunchWizard } from "@/components/launch-wizard";
import { LaunchProcess } from "@/components/launch-process";
import { LaunchApprovedQuotes } from "@/components/launch-approved-quotes";

export const metadata: Metadata = { title: "Launch a pair" };

export default function LaunchPage() {
  return (
    <div className="space-y-6">
      <div>
        <p className="kicker">Create a market</p>
        <h1 className="text-2xl font-semibold tracking-tight">Launch a pair</h1>
        <p className="text-sm text-muted-foreground">
          Create a token, choose an ACTIVE Asset Registry quote, then preview TOKEN / QUOTE before the factory transaction.
          Approved quote assets persist and can be reused for future launches.
        </p>
      </div>
      <LaunchProcess />
      <LaunchApprovedQuotes />
      <Suspense fallback={<div className="rounded-md border p-6 text-sm text-muted-foreground">Loading launch form…</div>}>
        <LaunchWizard />
      </Suspense>
    </div>
  );
}
