"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, Home, LineChart, ArrowLeftRight, Briefcase, Layers, ChevronDown } from "lucide-react";
import { WalletButton } from "@/components/wallet-button";
import { GlobalSearch } from "@/components/global-search";
import { Logo } from "@/components/logo";
import { PreviewState, previewKindFromConfig } from "@/components/preview-state";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from "@/components/ui/sheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useConfig } from "@/hooks/use-api";
import { BRAND } from "@/lib/product/catalog";
import { cn } from "@/lib/utils";
import { activeChain, isTestnet } from "@/lib/chain/config";

const PRIMARY = [
  { href: "/markets", label: "Markets" },
  { href: "/tokens", label: "Assets" },
  { href: "/pairs", label: "Pairs" },
  { href: "/launch", label: "Launch" },
];

const MORE = [
  { href: "/discovery", label: "Discovery" },
  { href: "/categories", label: "Categories" },
  { href: "/narratives", label: "Narratives" },
  { href: "/analytics", label: "Analytics" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/creator", label: "Creator" },
  { href: "/docs", label: "Docs" },
];

const ALL_NAV = [{ href: "/", label: "Home" }, ...PRIMARY, ...MORE];

export { Logo } from "@/components/logo";

export function SiteHeader() {
  const pathname = usePathname();
  const { data: config } = useConfig();
  const paused = config?.protocol?.tradingPaused || config?.protocol?.launchesPaused;
  const liveData = config?.dataMode === "live";
  const preview = previewKindFromConfig(config);

  const onDiscovery = pathname.startsWith("/discovery");

  return (
    <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur">
      {onDiscovery && (
        <div className="border-b border-sky-500/20 bg-sky-500/10 px-4 py-1 text-center text-[11px] text-sky-200">
          DISCOVERY · Robinhood Chain Mainnet · 4663 · Read-only. External markets cannot be traded on PairFi testnet.
        </div>
      )}
      {isTestnet && (
        <div className="border-b border-amber-500/20 bg-amber-500/10 px-4 py-1 text-center text-[11px] text-amber-200">
          PAIRFI TESTNET BETA · {activeChain.name} · {activeChain.id} · Test assets only
        </div>
      )}
      {liveData && (
        <div className="border-b border-sky-500/20 bg-sky-500/10 px-4 py-1 text-center text-[11px] text-sky-200">
          Market data: Robinhood Chain live (Uniswap + GeckoTerminal). Trading and launch use the connected wallet chain. Demo numbers are never mixed in.
        </div>
      )}
      {preview && (
        <div className="flex items-center justify-center gap-2 border-b border-white/10 bg-white/[0.03] px-4 py-1 text-[11px] text-muted-foreground">
          <PreviewState kind={preview} />
          {preview === "PRIVATE PREVIEW"
            ? "Transaction signing is locked in this preview. Discovery remains read-only."
            : "Demo catalog from the local indexer. Successful on-chain fills are never simulated."}
        </div>
      )}
      {paused && (
        <div className="border-b border-rose-500/20 bg-rose-500/10 px-4 py-1 text-center text-[11px] text-rose-200">
          Protocol emergency controls active: {config?.protocol?.tradingPaused ? "trading paused" : ""}
          {config?.protocol?.tradingPaused && config?.protocol?.launchesPaused ? " · " : ""}
          {config?.protocol?.launchesPaused ? "launches paused" : ""}.
        </div>
      )}
      <div className="mx-auto flex h-14 max-w-[1400px] items-center gap-4 px-4">
        <div className="flex min-w-0 items-center gap-3">
          <Logo />
          <p className="hidden truncate text-[10px] uppercase tracking-[0.18em] text-muted-foreground xl:block">{BRAND.line}</p>
        </div>
        <nav className="hidden items-center gap-1 lg:flex">
          {PRIMARY.map((n) => {
            const active = pathname === n.href || pathname.startsWith(`${n.href}/`);
            return (
              <Link
                key={n.href}
                href={n.href}
                className={cn(
                  "rounded px-2.5 py-1.5 text-sm text-muted-foreground hover:text-foreground",
                  active && "bg-white/5 text-foreground",
                )}
              >
                {n.label}
              </Link>
            );
          })}
          <DropdownMenu>
            <DropdownMenuTrigger className="inline-flex items-center gap-1 rounded px-2.5 py-1.5 text-sm text-muted-foreground hover:text-foreground">
              More <ChevronDown className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {MORE.map((n) => (
                <DropdownMenuItem key={n.href} asChild>
                  <Link href={n.href}>{n.label}</Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <GlobalSearch className="hidden w-72 md:block xl:w-96" />
          <WalletButton />
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Menu">
                <Menu className="size-4" />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-72">
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <div className="mt-6 flex flex-col gap-1">
                <GlobalSearch className="mb-3 md:hidden" />
                {ALL_NAV.map((n) => (
                  <Link key={n.href} href={n.href} className="rounded px-3 py-2 text-sm hover:bg-muted">
                    {n.label}
                  </Link>
                ))}
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}

const MOBILE = [
  { href: "/", label: "Home", icon: Home },
  { href: "/markets", label: "Markets", icon: LineChart },
  { href: "/pairs", label: "Pairs", icon: Layers },
  { href: "/launch", label: "Launch", icon: ArrowLeftRight },
  { href: "/portfolio", label: "Portfolio", icon: Briefcase },
];

export function MobileNav() {
  const pathname = usePathname();
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t bg-background/95 backdrop-blur lg:hidden">
      {MOBILE.map((m) => {
        const active = m.href === "/" ? pathname === "/" : pathname.startsWith(m.href);
        return (
          <Link key={m.href} href={m.href} className={cn("flex flex-col items-center gap-0.5 py-2 text-[10px]", active ? "text-primary" : "text-muted-foreground")}>
            <m.icon className="size-4" />
            {m.label}
          </Link>
        );
      })}
    </nav>
  );
}
