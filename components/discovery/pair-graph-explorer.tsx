"use client";
import Link from "next/link";
export function PairGraphExplorer({ address, routeBase = "discovery" }: { address: string; routeBase?: "discovery" | "native" }) {
  return <div><h1>Pair Graph unavailable</h1><p>The graph data service is not connected.</p><Link href={`${routeBase === "discovery" ? "/discovery" : ""}/assets/${encodeURIComponent(address)}`}>Back to asset</Link></div>;
}
