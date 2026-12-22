import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";

export const metadata: Metadata = {
  title: "My agents",
  description: "Sign in to see your DEXOMO agents. These are not paper positions.",
};

export default async function MyAgentsIndexPage() {
  if (!await readAgentOwnerId()) return <p className="p-6">Sign in to see your agents.</p>;
  redirect("/agents");
}
