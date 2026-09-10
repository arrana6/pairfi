"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, Loader2 } from "lucide-react";
import { useSearch } from "@/hooks/use-api";
import { StatusBadge, assetTypeLabel } from "@/components/status-badge";
import { formatUsd, shortAddress } from "@/lib/format";
import { cn } from "@/lib/utils";

export function GlobalSearch({ className, autoFocus = false }: { className?: string; autoFocus?: boolean }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [debounced, setDebounced] = useState("");
  const router = useRouter();
  const ref = useRef<HTMLDivElement>(null);
  const { data, isFetching } = useSearch(debounced);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const go = (href: string) => {
    setOpen(false);
    setQ("");
    router.push(href);
  };

  const hasResults = data && (data.markets.length || data.assets.length || data.narratives.length || data.creators.length);

  return (
    <div ref={ref} className={cn("relative", className)}>
      <div className="flex h-8 items-center gap-2 rounded-md border bg-input/30 px-2.5 text-sm focus-within:border-ring">
        {isFetching ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" /> : <Search className="size-3.5 text-muted-foreground" />}
        <input
          autoFocus={autoFocus}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder="Search token, pair, quote asset, contract…"
          className="w-full bg-transparent outline-none placeholder:text-muted-foreground"
        />
        <kbd className="hidden rounded border px-1 text-[10px] text-muted-foreground md:inline">/</kbd>
      </div>
      {open && debounced && (
        <div className="absolute left-0 right-0 top-9 z-50 max-h-[70vh] overflow-auto rounded-md border bg-popover p-1 shadow-xl">
          {!hasResults && !isFetching && <p className="px-3 py-4 text-sm text-muted-foreground">No results for “{debounced}”.</p>}
          {data?.markets.length ? (
            <Section title="Markets">
              {data.markets.map((m) => (
                <Row key={m.pairId} onClick={() => go(`/pairs/${m.pairId}`)}>
                  <span className="font-medium">{m.symbol}</span>
                  <span className="text-muted-foreground truncate">{m.name}</span>
                  <span className="ml-auto tabular text-xs">{formatUsd(m.priceUsd)}</span>
                  <StatusBadge status={m.status} />
                </Row>
              ))}
            </Section>
          ) : null}
          {data?.assets.length ? (
            <Section title="Quote assets">
              {data.assets.map((a) => (
                <Row key={a.address} onClick={() => go(`/assets/${a.address}`)}>
                  <span className="font-medium">{a.symbol}</span>
                  <span className="text-muted-foreground">{assetTypeLabel(a.type)}</span>
                  <span className="ml-auto text-xs text-muted-foreground">{a.marketCount} markets</span>
                  <StatusBadge status={a.status} />
                </Row>
              ))}
            </Section>
          ) : null}
          {data?.narratives.length ? (
            <Section title="Narratives">
              {data.narratives.map((n) => (
                <Row key={n.slug} onClick={() => go(`/narratives/${n.slug}`)}>
                  <span className="font-medium">{n.name}</span>
                </Row>
              ))}
            </Section>
          ) : null}
          {data?.creators.length ? (
            <Section title="Creators">
              {data.creators.map((c) => (
                <Row key={c.wallet} onClick={() => go(`/markets?creator=${c.wallet}`)}>
                  <span className="mono">{shortAddress(c.wallet, 6)}</span>
                  <span className="ml-auto text-xs text-muted-foreground">{c.markets} markets</span>
                </Row>
              ))}
            </Section>
          ) : null}
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="py-1">
      <p className="px-2 pb-1 text-[10px] uppercase tracking-wider text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}

function Row({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted">
      {children}
    </button>
  );
}
