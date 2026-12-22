import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";

export const metadata: Metadata = {
  title: "My agents",
  description: "Sign in to see your DEXOMO agents. These are not paper positions.",
};

export default async function MyAgentsIndexPage() {
  if (!await readAgentOwnerId()) {
    return (
      <div className="p-6">
        <h1 className="text-lg font-semibold">My agents</h1>
        <p className="mt-2 text-sm text-muted-foreground">Sign in to see your agents.</p>
      </div>
    );
  }
  redirect("/agents");
}
