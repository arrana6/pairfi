"use client";

import Link from "next/link";
import type { Market } from "@/lib/api/types";
import { MARKET_BOARDS, boardById, isRecentlyLaunched, type MarketBoardId } from "@/lib/product/catalog";
import { cn } from "@/lib/utils";

function boardHref(id: MarketBoardId): string {
  const board = boardById(id);
  const next = new URLSearchParams();
  if (board.id !== "all") next.set("board", board.id);
  if (board.sort) next.set("sort", board.sort);
  if (board.status) next.set("status", board.status);
  const qs = next.toString();
  return qs ? `/markets?${qs}` : "/markets";
}

export function MarketBoardTabs({
  value,
  className,
}: {
  value: string;
  className?: string;
}) {
  return (
    <div className={cn("flex gap-1 overflow-x-auto pb-1", className)} role="tablist" aria-label="Market boards">
      {MARKET_BOARDS.map((board) => {
        const active = value === board.id;
        return (
          <Link
            key={board.id}
            href={boardHref(board.id)}
            role="tab"
            aria-selected={active}
            scroll={false}
            className={cn(
              "shrink-0 rounded-md border px-3 py-1.5 text-xs",
              active ? "border-primary/50 bg-primary/10 text-foreground" : "bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            {board.label}
          </Link>
        );
      })}
    </div>
  );
}

export function filterBoardMarkets(markets: Market[] | undefined, boardId: string): Market[] {
  if (!markets) return [];
  const board = boardById(boardId);
  if (board.id === "launched") return markets.filter((m) => isRecentlyLaunched(m.createdAt));
  return markets;
}
