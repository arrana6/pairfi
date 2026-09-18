import Link from "next/link";
import { VenueBadge } from "@/components/discovery/venue-badge";
import { ClientTime } from "@/components/client-time";
import { pairGraphHref, type GraphEdge } from "@/lib/discovery/graph-model";
import { formatUsd } from "@/lib/format";

export function PairGraphList({
  edges,
  routeBase,
  hasMore,
  onLoadMore,
  emptyMessage,
}: {
  edges: GraphEdge[];
  routeBase: "discovery" | "assets";
  hasMore: boolean;
  onLoadMore?: () => void;
  emptyMessage: string;
}) {
  return (
    <section data-pair-graph-list className="space-y-2">
      <h2 className="text-lg font-semibold">Market relationships</h2>
      <p className="text-sm text-muted-foreground">
        Text equivalent of the graph. Each row is one discovered market with its own venue and pool identity.
      </p>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[860px] text-sm">
          <caption className="sr-only">Discovered markets connected to this asset</caption>
          <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-muted-foreground">
            <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left [&>th]:font-medium">
              <th>Pair</th>
              <th>Connected asset</th>
              <th>Venue</th>
              <th className="!text-right">Liquidity</th>
              <th className="!text-right">24h volume</th>
              <th className="!text-right">Price</th>
              <th className="!text-right">Age</th>
            </tr>
          </thead>
          <tbody>
            {edges.length === 0 && (
              <tr className="border-t">
                <td colSpan={7} className="px-3 py-10 text-center text-muted-foreground">
                  {emptyMessage}
                </td>
              </tr>
            )}
            {edges.map((edge) => (
              <tr key={edge.marketKey} className="border-t hover:bg-white/[0.02]">
                <td className="px-3 py-2">
                  <Link href={edge.href} className="font-medium hover:underline">
                    {edge.pair}
                  </Link>
                </td>
                <td className="px-3 py-2">
                  <Link href={pairGraphHref(edge.counterparty.address, routeBase)} className="hover:underline">
                    {edge.counterparty.symbol}
                  </Link>
                </td>
                <td className="px-3">
                  <VenueBadge classification={edge.classification} venueName={edge.venueName} venueId={edge.venueId} />
                </td>
                <td className="tabular px-3 text-right">{edge.liquidityUsd ? formatUsd(edge.liquidityUsd) : edge.liquidity ?? "—"}</td>
                <td className="tabular px-3 text-right">{edge.volume24hUsd ? formatUsd(edge.volume24hUsd) : "—"}</td>
                <td className="tabular px-3 text-right">{edge.priceUsd ? formatUsd(edge.priceUsd, false) : edge.priceQuote ?? "—"}</td>
                <td className="tabular px-3 text-right text-muted-foreground">
                  {edge.createdAt ? <ClientTime date={edge.createdAt} /> : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hasMore && onLoadMore && (
        <button type="button" onClick={onLoadMore} className="rounded-md border bg-card px-3 py-1.5 text-xs hover:border-primary/40">
          Load more relationships
        </button>
      )}
    </section>
  );
}
