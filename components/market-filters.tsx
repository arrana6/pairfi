"use client";

import { QueryStatus } from "@/components/public-query-state";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useAssets, useNarratives } from "@/hooks/use-api";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { X } from "lucide-react";
import { boardById, type MarketBoardId } from "@/lib/product/catalog";

const SORTS = [
  ["trending", "Trending"],
  ["volume", "Volume"],
  ["gainers", "Gainers"],
  ["losers", "Losers"],
  ["new", "New"],
  ["liquidity", "Liquidity"],
  ["relative", "Relative performance"],
  ["marketcap", "FDV"],
];
const TYPES = [
  ["CRYPTO", "Crypto"],
  ["STABLECOIN", "Stablecoins"],
  ["STOCK_TOKEN", "Stock Tokens"],
  ["ETF", "ETFs"],
  ["COMMODITY", "Commodities"],
  ["RWA", "RWAs"],
  ["FAN_TOKEN", "Fan Tokens"],
  ["OTHER", "Other"],
];
const STATUSES = [
  ["ACTIVE_CURVE", "Bonding curve"],
  ["GRADUATING", "Graduating"],
  ["GRADUATED", "Graduated"],
  ["PAUSED", "Paused"],
];

export function useMarketFilters() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const params = {
    sort: sp.get("sort") ?? "trending",
    quote: sp.get("quote") ?? undefined,
    type: sp.get("type") ?? undefined,
    status: sp.get("status") ?? undefined,
    narrative: sp.get("narrative") ?? undefined,
    creator: sp.get("creator") ?? undefined,
    q: sp.get("q") ?? undefined,
    board: (sp.get("board") as MarketBoardId | null) ?? "all",
    view: sp.get("view") === "cards" ? "cards" : "table",
  };
  const replace = useCallback(
    (mutate: (next: URLSearchParams) => void) => {
      const next = new URLSearchParams(sp.toString());
      mutate(next);
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [sp, router, pathname],
  );
  const set = useCallback(
    (key: string, value?: string) => {
      replace((next) => {
        next.delete("offset");
        next.delete("page");
        if (!value || value === "all") next.delete(key);
        else next.set(key, value);
      });
    },
    [replace],
  );
  const setBoard = useCallback(
    (id: MarketBoardId) => {
      const board = boardById(id);
      replace((next) => {
        next.delete("offset");
        next.delete("page");
        if (board.id === "all") next.delete("board");
        else next.set("board", board.id);
        if (board.sort) next.set("sort", board.sort);
        if (board.status) next.set("status", board.status);
        else if (id !== "all") next.delete("status");
      });
    },
    [replace],
  );
  const clear = () => router.replace(pathname, { scroll: false });
  const active = Object.entries(params).filter(([k, v]) => v && !(k === "sort" && v === "trending") && !(k === "board" && v === "all") && !(k === "view" && v === "table")).length;
  return { params, set, setBoard, clear, active };
}

export function MarketFilters() {
  const { params, set, clear, active } = useMarketFilters();
  const { data: assets } = useAssets();
  const narrativeQuery = useNarratives();
  const narratives = narrativeQuery.data;
  const urlQuery = params.q ?? "";
  const [draft, setDraft] = useState(urlQuery);
  const [seenQuery, setSeenQuery] = useState(urlQuery);
  if (seenQuery !== urlQuery) {
    setSeenQuery(urlQuery);
    setDraft(urlQuery);
  }
  useEffect(() => {
    const timer = setTimeout(() => {
      if ((params.q ?? "") !== draft) set("q", draft);
    }, 350);
    return () => clearTimeout(timer);
  }, [draft, params.q, set]);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input placeholder="Token, quote, pair, contract…" value={draft} onChange={(e) => setDraft(e.target.value)} className="h-8 w-56" />
      <Select value={params.sort} onValueChange={(v) => set("sort", v)}>
        <SelectTrigger className="h-8 w-44" size="sm">
          <SelectValue placeholder="Sort" />
        </SelectTrigger>
        <SelectContent>
          {SORTS.map(([k, l]) => (
            <SelectItem key={k} value={k}>
              {l}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={params.quote ?? "all"} onValueChange={(v) => set("quote", v)}>
        <SelectTrigger className="h-8 w-40" size="sm">
          <SelectValue placeholder="Quote asset" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All quote assets</SelectItem>
          {params.quote && !assets?.assets.some(a => a.address === params.quote) ? <SelectItem value={params.quote}>{params.quote}</SelectItem> : null}
          {assets?.assets.map((a) => (
            <SelectItem key={a.address} value={a.address}>
              {a.symbol}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={params.type ?? "all"} onValueChange={(v) => set("type", v)}>
        <SelectTrigger className="h-8 w-36" size="sm">
          <SelectValue placeholder="Asset type" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All types</SelectItem>
          {TYPES.map(([k, l]) => (
            <SelectItem key={k} value={k}>
              {l}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={params.status ?? "all"} onValueChange={(v) => set("status", v)}>
        <SelectTrigger className="h-8 w-36" size="sm">
          <SelectValue placeholder="Status" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All statuses</SelectItem>
          {STATUSES.map(([k, l]) => (
            <SelectItem key={k} value={k}>
              {l}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={params.narrative ?? "all"} onValueChange={(v) => set("narrative", v)}>
        <SelectTrigger className="h-8 w-36" size="sm">
          <SelectValue placeholder="Narrative" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All narratives</SelectItem>
          {params.narrative && !narratives?.narratives.some(n => n.slug === params.narrative) ? <SelectItem value={params.narrative}>{params.narrative}</SelectItem> : null}
          {narratives?.narratives.map((n) => (
            <SelectItem key={n.slug} value={n.slug}>
              {n.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {narrativeQuery.view.state === "UPSTREAM_UNAVAILABLE" ? <QueryStatus view={narrativeQuery.view} label="Narrative options" retry={narrativeQuery.retry} /> : null}
      {params.creator ? <span className="break-all text-xs">Creator: {params.creator}</span> : null}
      {active > 0 && (
        <Button size="sm" variant="ghost" onClick={clear}>
          <X className="size-3" /> Clear
        </Button>
      )}
    </div>
  );
}
