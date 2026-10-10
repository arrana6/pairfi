import { redirect } from "next/navigation";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
export default async function MyAgentsIndexPage() {
  if (!await readAgentOwnerId()) return <p className="p-6">Sign in to see your agents.</p>;
  redirect("/agents");
}
