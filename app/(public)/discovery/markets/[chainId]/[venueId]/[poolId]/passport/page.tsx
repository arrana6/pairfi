import Link from "next/link";
export const metadata = { title: "Pair passport", robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ chainId: string; venueId: string; poolId: string }> }) {
  const { chainId, venueId, poolId } = await params;
  return <div><h1>Pair Passport unavailable</h1><p>The passport data service is not connected.</p><Link href={`/discovery/markets/${encodeURIComponent(chainId)}/${encodeURIComponent(venueId)}/${encodeURIComponent(poolId)}`}>Back to market</Link></div>;
}
