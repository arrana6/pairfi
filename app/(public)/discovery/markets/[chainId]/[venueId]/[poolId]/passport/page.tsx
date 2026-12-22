import Link from "next/link";

export const metadata = { title: "Pair passport", robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ chainId: string; venueId: string; poolId: string }> }) {
  const { chainId, venueId, poolId } = await params;
  return (
    <div className="rounded-md border border-dashed p-10 text-center text-sm">
      <h1>Pair Passport unavailable</h1>
      <p className="mt-2 text-sm text-muted-foreground">The passport data service is not connected.</p>
      <Link href={`/discovery/markets/${encodeURIComponent(chainId)}/${encodeURIComponent(venueId)}/${encodeURIComponent(poolId)}`} className="mt-4 inline-flex h-11 items-center text-sm underline-offset-2 hover:underline">
        Back to market
      </Link>
    </div>
  );
}
