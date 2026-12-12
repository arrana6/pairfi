"use client";

import Link from "next/link";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { Menu, LineChart, Bot, ArrowLeftRight, Briefcase, BookOpen } from "lucide-react";
import { WalletButton } from "@/components/wallet-button";
import { GlobalSearch } from "@/components/global-search";
import { Logo } from "@/components/logo";
import { PreviewState, previewKindFromConfig } from "@/components/preview-state";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from "@/components/ui/sheet";
import { useConfig } from "@/hooks/use-api";
import { cn } from "@/lib/utils";
import { activeChain, isTestnet } from "@/lib/chain/config";

export const PRIMARY_NAV = [
  { href: "/", label: "Terminal" },
  { href: "/agents", label: "Agents" },
  { href: "/markets", label: "Markets" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/docs", label: "Docs" },
];
const ALL_NAV = PRIMARY_NAV;

export { Logo } from "@/components/logo";

export function SiteHeader() {
  const [menuOpen, setMenuOpen] = useState(false);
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
          Robinhood Chain · 4663 · Discovery only
        </div>
      )}
      {isTestnet && !onDiscovery && (
        <div className="border-b border-amber-500/20 bg-amber-500/10 px-4 py-1 text-center text-[11px] text-amber-200">
          PAIRFI TESTNET BETA · {activeChain.name} · {activeChain.id} · Test assets only
        </div>
      )}
      {liveData && onDiscovery && (
        <div className="border-b border-sky-500/20 bg-sky-500/10 px-4 py-1 text-center text-[11px] text-sky-200">
          Market data: Robinhood Chain (Uniswap + GeckoTerminal). Chain-head coverage is not published. Trading and launch use the connected wallet chain. Demo numbers are never mixed in.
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

        </div>
        <nav className="hidden items-center gap-1 lg:flex">
          {PRIMARY_NAV.map((n) => {
            const active = navActive(n.href, pathname);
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

        </nav>
        <div className="ml-auto flex items-center gap-2">
          <GlobalSearch className="hidden w-56 md:block xl:w-72" />
          <WalletButton />
          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Menu">
                <Menu className="size-4" />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-72">
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <div className="mt-6 flex flex-col gap-1">
                <GlobalSearch className="mb-3 md:hidden" onNavigate={() => setMenuOpen(false)} />
                {ALL_NAV.map((n) => (
                  <Link key={n.href} href={n.href} onClick={() => setMenuOpen(false)} className="rounded px-3 py-2 text-sm hover:bg-muted">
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
  { href: "/", label: "Terminal", icon: LineChart },
  { href: "/agents", label: "Agents", icon: Bot },
  { href: "/markets", label: "Markets", icon: ArrowLeftRight },
  { href: "/portfolio", label: "Portfolio", icon: Briefcase },
  { href: "/docs", label: "Docs", icon: BookOpen },
];

function navActive(href: string, pathname: string) {
  if (href === "/") return pathname === "/" || pathname.startsWith("/discovery") || pathname.startsWith("/pairs") || pathname.startsWith("/tokens");
  if (href === "/markets") return pathname === "/markets" || pathname.startsWith("/markets/") || pathname.startsWith("/launch") || pathname.startsWith("/creator");
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function MobileNav() {
  const pathname = usePathname();
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t bg-background/95 backdrop-blur lg:hidden">
      {MOBILE.map((m) => {
        const active = navActive(m.href, pathname);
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
