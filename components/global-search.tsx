"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Search, Loader2 } from "lucide-react";
import type { SearchResult } from "@/hooks/use-api";
import { StatusBadge, assetTypeLabel } from "@/components/status-badge";
import { formatUsd, shortAddress } from "@/lib/format";
import { looksLikeContractAddress, looksLikeV4PoolId, searchMatchKind, searchMatchLabel } from "@/lib/product/graduation";
import { classifySearchEvidence, searchEvidenceMessage } from "@/lib/product/search-evidence";
import { presentContractSearch } from "@/lib/home/search-identity";
import { activeMarketSource } from "@/components/terminal-ui";
import { cn } from "@/lib/utils";

async function fetchSearch(q: string, terminalScope: boolean, signal?: AbortSignal): Promise<SearchResult> {
  const qs = new URLSearchParams({ q });
  if (terminalScope) qs.set("scope", "terminal");
  const res = await fetch(`/api/search?${qs}`, { signal, cache: "no-store" });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? "Search unavailable");
  }
  return res.json() as Promise<SearchResult>;
}

/**
 * Global search. Terminal scope is derived from pathname inside this component (no header edit):
 * on /discovery* the query uses scope=terminal so only Robinhood Chain (4663) Discovery hits appear.
 * Native DEXOMO (46630) never mixes onto the terminal surface.
 */
export function GlobalSearch({
  className,
  autoFocus = false,
  onNavigate,
  onSelect,
  inline = false,
}: {
  className?: string;
  autoFocus?: boolean;
  onNavigate?: () => void;
  /** When set, selection calls this instead of navigating (Compare picker). */
  onSelect?: (href: string) => void;
  inline?: boolean;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [debounced, setDebounced] = useState("");
  const [active, setActive] = useState(0);
  const router = useRouter();
  const pathname = usePathname();
  const terminalScope = activeMarketSource(pathname) === "terminal";
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { data, isFetching, isError } = useQuery({
    queryKey: ["search", debounced, terminalScope ? "terminal" : "all"],
    queryFn: ({ signal }) => fetchSearch(debounced, terminalScope, signal),
    enabled: debounced.length > 0,
    staleTime: 10_000,
  });

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(q.trim());
      setActive(0);
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !isTypingTarget(e.target)) {
        const input = inputRef.current;
        if (!input || input.getClientRects().length === 0) return;
        e.preventDefault();
        input.focus();
        setOpen(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const go = (href: string) => {
    setOpen(false);
    setQ("");
    setActive(0);
    onNavigate?.();
    if (onSelect) onSelect(href);
    else router.push(href);
  };

  const rows = buildRows(data, debounced, go, terminalScope);
  const hasResults = rows.length > 0;
  const looksLikeAddress = looksLikeContractAddress(debounced);
  const looksLikePoolId = looksLikeV4PoolId(debounced);
  const contract = presentContractSearch(data?.identity, debounced, data?.markets ?? []);
  const placeholder = "Search markets";
  const idleHint = terminalScope
    ? "Search Uniswap V2 and V4 pools on Robinhood Chain (4663) by name, symbol, token address, pool address, or V4 PoolId. Trading is not enabled."
    : "Search a DEXOMO token or a Robinhood Chain market by name, symbol, contract, or pool.";

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(rows.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && rows[active]) {
      e.preventDefault();
      rows[active].go();
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div ref={ref} className={cn("relative", className)} onBlur={(event) => { if (!inline && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
      <div className={cn("flex items-center gap-2 rounded-md border bg-input/30 px-2.5 text-sm focus-within:border-ring", inline ? "h-11" : "h-11 lg:h-8")}>
        {isFetching ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" /> : <Search className="size-3.5 text-muted-foreground" />}
        <input
          ref={inputRef}
          autoFocus={autoFocus}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          aria-label={terminalScope ? "Search Robinhood Chain markets" : "Search markets"}
          placeholder={placeholder}
          className="w-full bg-transparent outline-none placeholder:text-muted-foreground"
        />
        <kbd className="hidden rounded border px-1 text-[10px] text-muted-foreground md:inline">/</kbd>
      </div>
      {open && !debounced && (
        <div className={cn("rounded-md border bg-popover p-3 text-xs text-muted-foreground shadow-xl", inline ? "mt-2" : "absolute left-0 right-0 top-9 z-50")}>
          <p className="kicker">Search</p>
          <p className="mt-1">{idleHint}</p>
        </div>
      )}
      {open && debounced && (
        <div className={cn("max-h-[70vh] overflow-auto rounded-md border bg-popover p-1 shadow-xl", inline ? "mt-2" : "absolute left-0 right-0 top-9 z-50")}>
          {data?.warning && <p role="status" className="px-3 py-2 text-xs text-muted-foreground">{data.warning}</p>}
          {isError && <p role="status" className="px-3 py-4 text-sm text-muted-foreground">Search is temporarily unavailable. Please try again.</p>}
          {!isError && !data ? (
            <p role="status" className="px-3 py-4 text-sm text-muted-foreground">Searching indexed markets…</p>
          ) : null}
          {contract ? (
            <div role="status" className="px-3 py-2 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">{contract.heading}</p>
              <p className="mt-1">{contract.detail}</p>
              {contract.symbol || contract.name ? <p className="mt-1">{[contract.symbol, contract.name].filter(Boolean).join(" · ")}</p> : null}
              <p className="mt-1">{contract.absentFromIndex ? "No indexed market. The contract identification stands on its own." : `${contract.indexedMarketCount} indexed markets.`}</p>
              <p>{contract.liquidity.label}</p>
            </div>
          ) : null}
          {!hasResults && !contract && !isError && data ? (
            <p role="status" className="px-3 py-4 text-sm text-muted-foreground">
              {searchEvidenceMessage(
                data.queryStatus === "invalid_address"
                  ? "invalid"
                  : classifySearchEvidence({
                      query: debounced,
                      loading: false,
                      error: false,
                      indexedHit: false,
                    }),
                terminalScope ? "terminal" : "markets",
              )}
            </p>
          ) : null}
          {hasResults && data && !contract ? (
            <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
              {searchEvidenceMessage("indexed", terminalScope ? "terminal" : "markets")}
            </p>
          ) : null}
          {group(rows, "token").length ? (
            <Section title="Tokens">
              {group(rows, "token").map((row) => (
                <Row key={row.key} active={rows[active]?.key === row.key} onClick={row.go}>
                  {row.children}
                </Row>
              ))}
            </Section>
          ) : null}
          {group(rows, "pair").length ? (
            <Section title="Pairs">
              {group(rows, "pair").map((row) => (
                <Row key={row.key} active={rows[active]?.key === row.key} onClick={row.go}>
                  {row.children}
                </Row>
              ))}
            </Section>
          ) : null}
          {group(rows, "pool").length ? (
            <Section title="Pools">
              {group(rows, "pool").map(row => <Row key={row.key} active={rows[active]?.key === row.key} onClick={row.go}>{row.children}</Row>)}
            </Section>
          ) : null}
          {group(rows, "quote").length ? (
            <Section title={looksLikePoolId ? "Quote assets" : looksLikeAddress ? "Contracts · quote assets" : "Quote assets"}>
              {group(rows, "quote").map((row) => (
                <Row key={row.key} active={rows[active]?.key === row.key} onClick={row.go}>
                  {row.children}
                </Row>
              ))}
            </Section>
          ) : null}
          {group(rows, "narrative").length ? (
            <Section title="Narratives">
              {group(rows, "narrative").map((row) => (
                <Row key={row.key} active={rows[active]?.key === row.key} onClick={row.go}>
                  {row.children}
                </Row>
              ))}
            </Section>
          ) : null}
          {group(rows, "creator").length ? (
            <Section title="Creators">
              {group(rows, "creator").map((row) => (
                <Row key={row.key} active={rows[active]?.key === row.key} onClick={row.go}>
                  {row.children}
                </Row>
              ))}
            </Section>
          ) : null}
        </div>
      )}
    </div>
  );
}

type RowKind = "token" | "pair" | "pool" | "quote" | "narrative" | "creator";
type SearchRow = { key: string; kind: RowKind; go: () => void; children: React.ReactNode };

function buildRows(
  data: SearchResult | undefined,
  q: string,
  go: (href: string) => void,
  terminalScope: boolean,
): SearchRow[] {
  if (!data) return [];
  const rows: SearchRow[] = [];
  const tokens = (data.tokens ?? []).filter((t) => (terminalScope ? t.source === "discovery" : true));
  const markets = data.markets.filter((m) => (terminalScope ? m.source === "discovery" : true));
  for (const t of tokens) {
    rows.push({
      key: `token-${t.source}-${t.address}`,
      kind: "token",
      go: () => go(t.href ?? (t.source === "discovery" ? `/discovery/assets/${t.address}` : `/tokens/${t.address}`)),
      children: (
        <>
          <span className="font-medium">{t.symbol}</span>
          <span className="text-muted-foreground">{t.name}</span>
          <span className="mono text-[10px] text-muted-foreground">{shortAddress(t.address, 4)}</span>
          <span className="ml-auto text-xs text-muted-foreground">{t.marketCount} {t.source === "discovery" ? "matched pairs" : "markets"}</span>
        </>
      ),
    });
  }
  for (const m of markets) {
    const [base, quote] = m.symbol.split(" / ");
    const match = searchMatchLabel(searchMatchKind(q, m));
    const href = m.href ?? (m.source === "discovery" ? null : `/pairs/${m.pairId}`);
    if (!href) continue;
    // Terminal scope: refuse any non-discovery href (including accidental native paths).
    if (terminalScope && !href.startsWith("/discovery/")) continue;
    rows.push({
      key: `pair-${m.pairId}`,
      kind: m.resultKind ?? "pair",
      go: () => go(href),
      children: (
        <>
          <span className="font-medium">
            {base ?? m.symbol}
            {quote ? <span className="text-muted-foreground"> / {quote}</span> : null}
          </span>
          <span className="truncate text-muted-foreground">{m.source === "discovery" && m.baseAddress ? shortAddress(m.baseAddress) : match ?? m.name}</span>
          <span className="text-[10px] text-muted-foreground">{m.venueLabel ?? ""}{m.poolCount && m.poolCount > 1 ? ` · ${m.poolCountLowerBound ? "≥" : ""}${m.poolCount} pools` : ""}</span>
          <span className="ml-auto tabular text-xs">{m.priceUsd ? formatUsd(m.priceUsd, false) : "—"}</span>
          {m.source === "pairfi" && m.status ? <span className="text-[10px] text-muted-foreground">{m.status}</span> : null}
        </>
      ),
    });
  }
  // Quote assets / narratives / creators are DEXOMO-native — omit on the 4663 terminal surface.
  if (!terminalScope) {
    for (const a of data.assets) {
      rows.push({
        key: `quote-${a.address}`,
        kind: "quote",
        go: () => go(`/assets/${a.address}`),
        children: (
          <>
            <span className="font-medium">{a.symbol}</span>
            <span className="text-muted-foreground">{assetTypeLabel(a.type)}</span>
            <span className="mono text-[10px] text-muted-foreground">{shortAddress(a.address, 4)}</span>
            <span className="ml-auto text-xs text-muted-foreground">{a.marketCount} markets</span>
            <StatusBadge status={a.status} />
          </>
        ),
      });
    }
  }
  return rows;
}

function group(rows: SearchRow[], kind: RowKind) {
  return rows.filter((r) => r.kind === kind);
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="py-1">
      <p className="px-2 pb-1 text-[10px] uppercase tracking-wider text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}

function Row({ children, onClick, active }: { children: React.ReactNode; onClick: () => void; active?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={cn("flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 rounded px-2 py-1.5 text-left text-sm hover:bg-muted", active && "bg-muted")}>
      {children}
    </button>
  );
}

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}
