import Link from "next/link";
export const metadata = { title: "Pair graph", robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return <div><h1>Pair Graph unavailable</h1><p>The graph data service is not connected.</p><Link href={`/discovery/assets/${encodeURIComponent(address)}`}>Back to asset</Link></div>;
}
