import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AgentDetail } from "@/components/agents/agent-detail";
import { AGENTS, getAgent } from "@/lib/agents/catalog";

export function generateStaticParams() {
  return AGENTS.map((agent) => ({ slug: agent.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const agent = getAgent(slug);
  if (!agent) return { title: "Agents" };
  return {
    title: agent.name,
    description: agent.summary,
  };
}

export default async function AgentPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const agent = getAgent(slug);
  if (!agent) notFound();
  return <AgentDetail agent={agent} query={query} />;
}
