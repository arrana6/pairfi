"use client";

import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useCallback } from "react";
import { useAssets, useNarratives } from "@/hooks/use-api";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { X } from "lucide-react";

const SORTS = [
  ["trending", "Trending"],
  ["volume", "Volume"],
  ["gainers", "Gainers"],
  ["losers", "Losers"],
  ["new", "New"],
  ["liquidity", "Liquidity"],
  ["relative", "Relative performance"],
  ["marketcap", "Market cap"],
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
  };
  const set = useCallback(
    (key: string, value?: string) => {
      const next = new URLSearchParams(sp.toString());
      if (!value || value === "all") next.delete(key);
      else next.set(key, value);
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [sp, router, pathname],
  );
  const clear = () => router.replace(pathname, { scroll: false });
  const active = Object.entries(params).filter(([k, v]) => v && !(k === "sort" && v === "trending")).length;
  return { params, set, clear, active };
}

export function MarketFilters() {
  const { params, set, clear, active } = useMarketFilters();
  const { data: assets } = useAssets();
  const { data: narratives } = useNarratives();

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input placeholder="Filter by token or ticker…" value={params.q ?? ""} onChange={(e) => set("q", e.target.value)} className="h-8 w-48" />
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
          {narratives?.narratives.map((n) => (
            <SelectItem key={n.slug} value={n.slug}>
              {n.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {active > 0 && (
        <Button size="sm" variant="ghost" onClick={clear}>
          <X className="size-3" /> Clear
        </Button>
      )}
    </div>
  );
}
