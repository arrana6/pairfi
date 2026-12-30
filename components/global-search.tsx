"use client";

import { useEffect, useId, useRef, useState } from "react";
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
  const listId = useId();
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

  const rows = displayRows(buildRows(data, debounced, go, terminalScope));
  const hasResults = rows.length > 0;
  const looksLikeAddress = looksLikeContractAddress(debounced);
  const looksLikePoolId = looksLikeV4PoolId(debounced);
  const contract = presentContractSearch(data?.identity, debounced, data?.markets ?? []);
  const placeholder = "Search markets";
  const idleHint = terminalScope
    ? "Search Uniswap V2 and V4 pools on Robinhood Chain (4663) by name, symbol, token address, pool address, or V4 PoolId. Trading is not enabled."
    : "Search a DEXOMO token or a Robinhood Chain market by name, symbol, contract, or pool.";
  const activeId = hasResults ? `${listId}-opt-${active}` : undefined;
  const panelClass = cn(
    "border border-pf-line-strong bg-pf-ink-1 text-pf-fg-2",
    inline ? "mt-2" : "absolute left-0 right-0 top-full z-50 mt-1",
  );

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(Math.max(rows.length - 1, 0), i + 1));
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
      <div className={cn("flex items-center gap-2 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2.5 text-sm focus-within:border-pf-accent focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-pf-accent", inline ? "h-11" : "h-11 lg:h-8")}>
        {isFetching ? <Loader2 className="size-3.5 animate-spin text-pf-fg-3" /> : <Search className="size-3.5 text-pf-fg-3" />}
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
          role="combobox"
          aria-label={terminalScope ? "Search Robinhood Chain markets" : "Search markets"}
          aria-expanded={open}
          aria-controls={open && debounced ? listId : undefined}
          aria-haspopup="listbox"
          aria-autocomplete="list"
          aria-activedescendant={open ? activeId : undefined}
          placeholder={placeholder}
          className="w-full bg-transparent text-pf-fg-1 outline-none placeholder:text-pf-fg-3"
        />
        <kbd className="hidden rounded border border-pf-line px-1 text-[10px] text-pf-fg-3 md:inline">/</kbd>
      </div>
      {open && !debounced && (
        <div role="status" className={cn(panelClass, "p-3 pf-t-xs")}>
          <p className="pf-t-micro uppercase tracking-[0.12em] text-pf-fg-3">Search</p>
          <p className="mt-1">{idleHint}</p>
        </div>
      )}
      {open && debounced && (
        <div className={cn(panelClass, "max-h-[70vh] overflow-auto p-1")}>
          {data?.warning && <p role="status" className="px-3 py-2 pf-t-xs text-pf-fg-3">{data.warning}</p>}
          {isError && <p role="status" className="px-3 py-4 pf-t-sm text-pf-fg-3">Search is temporarily unavailable. Please try again.</p>}
          {!isError && !data ? (
            <p role="status" className="px-3 py-4 pf-t-sm text-pf-fg-3">Searching indexed markets…</p>
          ) : null}
          {contract ? (
            <div role="status" className="px-3 py-2 pf-t-xs text-pf-fg-3">
              <p className="font-medium text-pf-fg-1">{contract.heading}</p>
              <p className="mt-1">{contract.detail}</p>
              {contract.symbol || contract.name ? <p className="mt-1">{[contract.symbol, contract.name].filter(Boolean).join(" · ")}</p> : null}
              <p className="mt-1">{contract.absentFromIndex ? "No indexed market. The contract identification stands on its own." : `${contract.indexedMarketCount} indexed markets.`}</p>
              <p>{contract.liquidity.label}</p>
            </div>
          ) : null}
          {!hasResults && !contract && !isError && data ? (
            <p role="status" className="px-3 py-4 pf-t-sm text-pf-fg-3">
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
            <p role="status" className="px-3 py-2 pf-t-xs text-pf-fg-3">
              {searchEvidenceMessage("indexed", terminalScope ? "terminal" : "markets")}
            </p>
          ) : null}
          <div id={listId} role="listbox" aria-label="Search results">
          {group(rows, "token").length ? (
            <Section title="Tokens">
              {group(rows, "token").map((row) => (
                <Row key={row.key} id={`${listId}-opt-${rows.indexOf(row)}`} active={rows[active]?.key === row.key} onClick={row.go}>
                  {row.children}
                </Row>
              ))}
            </Section>
          ) : null}
          {group(rows, "pair").length ? (
            <Section title="Pairs">
              {group(rows, "pair").map((row) => (
                <Row key={row.key} id={`${listId}-opt-${rows.indexOf(row)}`} active={rows[active]?.key === row.key} onClick={row.go}>
                  {row.children}
                </Row>
              ))}
            </Section>
          ) : null}
          {group(rows, "pool").length ? (
            <Section title="Pools">
              {group(rows, "pool").map(row => <Row key={row.key} id={`${listId}-opt-${rows.indexOf(row)}`} active={rows[active]?.key === row.key} onClick={row.go}>{row.children}</Row>)}
            </Section>
          ) : null}
          {group(rows, "quote").length ? (
            <Section title={looksLikePoolId ? "Quote assets" : looksLikeAddress ? "Contracts · quote assets" : "Quote assets"}>
              {group(rows, "quote").map((row) => (
                <Row key={row.key} id={`${listId}-opt-${rows.indexOf(row)}`} active={rows[active]?.key === row.key} onClick={row.go}>
                  {row.children}
                </Row>
              ))}
            </Section>
          ) : null}
          {group(rows, "narrative").length ? (
            <Section title="Narratives">
              {group(rows, "narrative").map((row) => (
                <Row key={row.key} id={`${listId}-opt-${rows.indexOf(row)}`} active={rows[active]?.key === row.key} onClick={row.go}>
                  {row.children}
                </Row>
              ))}
            </Section>
          ) : null}
          {group(rows, "creator").length ? (
            <Section title="Creators">
              {group(rows, "creator").map((row) => (
                <Row key={row.key} id={`${listId}-opt-${rows.indexOf(row)}`} active={rows[active]?.key === row.key} onClick={row.go}>
                  {row.children}
                </Row>
              ))}
            </Section>
          ) : null}
          </div>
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
          <span className="font-medium text-pf-fg-1">{t.symbol}</span>
          <span className="text-pf-fg-3">{t.name}</span>
          <span className="mono text-[10px] text-pf-fg-3">{shortAddress(t.address, 4)}</span>
          <span className="ml-auto text-xs text-pf-fg-3">{t.marketCount} {t.source === "discovery" ? "matched pairs" : "markets"}</span>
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
          <span className="font-medium text-pf-fg-1">
            {base ?? m.symbol}
            {quote ? <span className="text-pf-fg-3"> / {quote}</span> : null}
          </span>
          <span className="truncate text-pf-fg-3">{m.source === "discovery" && m.baseAddress ? shortAddress(m.baseAddress) : match ?? m.name}</span>
          <span className="text-[10px] text-pf-fg-3">{m.venueLabel ?? ""}{m.poolCount && m.poolCount > 1 ? ` · ${m.poolCountLowerBound ? "≥" : ""}${m.poolCount} pools` : ""}</span>
          <span className="ml-auto text-right">
            <span className="tabular block text-xs text-pf-fg-1">{m.priceUsd ? formatUsd(m.priceUsd, false) : "—"}</span>
            <span className="block text-[10px] text-pf-fg-3">{m.priceUsd ? "Indexed · unverified" : "Price unavailable"}</span>
          </span>
          {m.source === "pairfi" && m.status ? <span className="text-[10px] text-pf-fg-3">{m.status}</span> : null}
        </>
      ),
    });
  }
  // Quote assets / narratives / creators are DEXOMO-native — omit on the 4663 terminal surface.
  if (!terminalScope) {
    for (const narrative of data.narratives ?? []) {
      rows.push({
        key: `narrative-${narrative.slug}`,
        kind: "narrative",
        go: () => go(`/narratives/${narrative.slug}`),
        children: (
          <>
            <span className="font-medium text-pf-fg-1">{narrative.name}</span>
            <span className="text-pf-fg-3">Narrative</span>
          </>
        ),
      });
    }
    for (const creator of data.creators ?? []) {
      rows.push({
        key: `creator-${creator.wallet}`,
        kind: "creator",
        go: () => go(`/markets?creator=${creator.wallet}`),
        children: (
          <>
            <span className="font-medium text-pf-fg-1">{shortAddress(creator.wallet, 4)}</span>
            <span className="text-pf-fg-3">Creator · {creator.markets} markets</span>
          </>
        ),
      });
    }
    for (const a of data.assets) {
      rows.push({
        key: `quote-${a.address}`,
        kind: "quote",
        go: () => go(`/assets/${a.address}`),
        children: (
          <>
            <span className="font-medium text-pf-fg-1">{a.symbol}</span>
            <span className="text-pf-fg-3">{assetTypeLabel(a.type)}</span>
            <span className="mono text-[10px] text-pf-fg-3">{shortAddress(a.address, 4)}</span>
            <span className="ml-auto text-xs text-pf-fg-3">{a.marketCount} markets</span>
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

function displayRows(rows: SearchRow[]) {
  return (["token", "pair", "pool", "quote", "narrative", "creator"] as const).flatMap((kind) => group(rows, kind));
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="py-1">
      <p className="px-2 pb-1 text-[10px] uppercase tracking-wider text-pf-fg-3">{title}</p>
      {children}
    </div>
  );
}

function Row({ children, onClick, active, id }: { children: React.ReactNode; onClick: () => void; active?: boolean; id: string }) {
  return (
    <button
      id={id}
      type="button"
      role="option"
      tabIndex={-1}
      aria-selected={active}
      onClick={onClick}
      className={cn("flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-[var(--pf-radius)] px-2 py-1.5 text-left text-sm hover:bg-pf-ink-2", active && "bg-pf-ink-2")}
    >
      {children}
    </button>
  );
}

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}
