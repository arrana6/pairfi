"use client";

import { compactEdgeCaption, shortPoolId, venueLabel, type LaidOutEdge, type LaidOutNode } from "@/lib/discovery/graph-model";
import { formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

function edgeStroke(label: string, active: boolean) {
  if (active) return "oklch(0.82 0.14 80)";
  if (label === "PAIRFI") return "oklch(0.74 0.14 160 / 0.85)";
  if (label.startsWith("UNISWAP V4")) return "oklch(0.72 0.16 300 / 0.85)";
  return "oklch(0.72 0.08 220 / 0.75)";
}

export function PairGraphCanvas({
  nodes,
  edges,
  width,
  height,
  selectedMarketKey,
  hoveredMarketKey,
  onHover,
  compactLabels,
}: {
  nodes: LaidOutNode[];
  edges: LaidOutEdge[];
  width: number;
  height: number;
  selectedMarketKey?: string | null;
  hoveredMarketKey?: string | null;
  onHover: (marketKey: string | null) => void;
  compactLabels: boolean;
}) {
  const center = nodes.find((n) => n.isCenter);
  return (
    <svg
      data-pair-graph-canvas
      viewBox={`0 0 ${width} ${height}`}
      className="h-full w-full min-h-[320px]"
      role="group"
      aria-label={center ? `Pair graph centered on ${center.symbol}` : "Pair graph"}
    >
      <rect width={width} height={height} fill="transparent" />
      {edges.map((edge) => {
        const active = edge.marketKey === selectedMarketKey || edge.marketKey === hoveredMarketKey;
        const label = compactEdgeCaption(edge);
        const venue = venueLabel(edge);
        return (
          <g key={edge.marketKey}>
            <a
              href={edge.href}
              aria-label={`${edge.pair} on ${label}. Liquidity ${edge.liquidityUsd ? formatUsd(edge.liquidityUsd) : "unknown"}`}
              onMouseEnter={() => onHover(edge.marketKey)}
              onMouseLeave={() => onHover(null)}
              onFocus={() => onHover(edge.marketKey)}
              onBlur={() => onHover(null)}
            >
              <path
                d={edge.d}
                fill="none"
                stroke={edgeStroke(venue, active)}
                strokeWidth={active ? 3.2 : 1.8}
                strokeLinecap="round"
              />
              {(!compactLabels || active) && (
                <text
                  x={edge.labelX}
                  y={edge.labelY}
                  textAnchor="middle"
                  className="pointer-events-none"
                  fill="oklch(0.86 0.02 250)"
                  fontSize={10}
                >
                  <tspan x={edge.labelX} dy="-0.35em">
                    {label}
                  </tspan>
                  <tspan x={edge.labelX} dy="1.2em" fill="oklch(0.72 0.02 250)">
                    {edge.liquidityUsd ? formatUsd(edge.liquidityUsd) : shortPoolId(edge.poolId)}
                  </tspan>
                </text>
              )}
            </a>
          </g>
        );
      })}
      {nodes.map((node) => (
        <g key={node.address} transform={`translate(${node.x}, ${node.y})`}>
          <a href={node.href} aria-label={node.isCenter ? `${node.symbol}, selected asset` : `${node.symbol}, ${node.marketCount} markets`}>
            <circle
              r={node.r}
              className={cn(node.isCenter ? "fill-[oklch(0.22_0.03_80)] stroke-[oklch(0.8_0.14_80)]" : "fill-[oklch(0.2_0.02_250)] stroke-white/25 hover:stroke-[oklch(0.8_0.14_80)]")}
              strokeWidth={node.isCenter ? 2.4 : 1.4}
            />
            <text textAnchor="middle" dy="0.35em" fill="oklch(0.95 0.02 90)" fontSize={node.isCenter ? 13 : 11} fontWeight={600}>
              {node.symbol.slice(0, 6)}
            </text>
          </a>
        </g>
      ))}
    </svg>
  );
}
