import { CreatePairFlow } from "@/components/create-pair-flow";

export const dynamic = "force-dynamic";

export default async function CreatePairPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  return (
    <CreatePairFlow
      proposalId={one(query.proposalId)}
      base={one(query.base)}
      quote={one(query.quote)}
    />
  );
}

function one(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.trim() ? raw.trim() : null;
}
