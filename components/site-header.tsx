"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Menu, LineChart, Bot, ArrowLeftRight, Briefcase, BookOpen } from "lucide-react";
import { WalletButton } from "@/components/wallet-button";
import { GlobalSearch } from "@/components/global-search";
import { Logo } from "@/components/logo";
import { PreviewState, previewKindFromConfig } from "@/components/preview-state";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from "@/components/ui/sheet";
import { activeMarketSource, TERMINAL_HOME_HREF } from "@/components/terminal-ui/market-source";
import { MarketSourceSwitch } from "@/components/terminal-ui/market-source-switch";
import { useConfig } from "@/hooks/use-api";
import { activeChain, isTestnet } from "@/lib/chain/config";

export const PRIMARY_NAV = [
  { href: TERMINAL_HOME_HREF, label: "Terminal" },
  { href: "/agents", label: "Agents" },
  { href: "/markets", label: "Markets" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/docs", label: "Docs" },
];
const ALL_NAV = PRIMARY_NAV;

export { Logo } from "@/components/logo";

/** One line of the status rail above the bar. Plain text only: banners state facts and never carry actions. */
function Banner({ tone, children }: { tone: "info" | "warn" | "alert" | "neutral"; children: ReactNode }) {
  return (
    <div className="pf-banner" data-tone={tone}>
      {children}
    </div>
  );
}

export function SiteHeader() {
  const [menuOpen, setMenuOpen] = useState(false);
  const pathname = usePathname();
  const [sourceReady, setSourceReady] = useState(false);
  useEffect(() => {
    setSourceReady(true);
  }, []);
  const { data: config } = useConfig();
  const paused = config?.protocol?.tradingPaused || config?.protocol?.launchesPaused;
  const liveData = config?.dataMode === "live";
  const preview = previewKindFromConfig(config);

  // Banners follow the market source the page content actually belongs to (chains never mix on one surface).
  const onDiscovery = sourceReady && activeMarketSource(pathname) === "terminal";
  const closeMenu = () => setMenuOpen(false);

  return (
    <>
      <div className="pf-terminal pf-chrome">
        {onDiscovery && (
          <Banner tone="info">
            Robinhood Chain · 4663 · Discovery only{liveData ? " · Live" : ""}
          </Banner>
        )}
        {config?.nativeAvailable === false && !onDiscovery ? (
          <Banner tone="warn">
            {config.nativeUnavailableReason ?? "PairFi native 46630 data is not configured."}
          </Banner>
        ) : null}
        {isTestnet && !onDiscovery && (
          <Banner tone="warn">PAIRFI TESTNET BETA · {activeChain.name} · {activeChain.id} · Test assets only</Banner>
        )}
        {preview && (
          <Banner tone="neutral">
            <PreviewState kind={preview} />
            {preview === "PRIVATE PREVIEW" ? "Read-only preview" : "Demo catalog"}
          </Banner>
        )}
        {paused && (
          <div className="pf-banner" data-tone="alert" role="status">
            Protocol emergency controls active: {config?.protocol?.tradingPaused ? "trading paused" : ""}
            {config?.protocol?.tradingPaused && config?.protocol?.launchesPaused ? " · " : ""}
            {config?.protocol?.launchesPaused ? "launches paused" : ""}.
          </div>
        )}
      </div>
      <header className="pf-terminal pf-chrome sticky top-0 z-40 border-b border-pf-line bg-pf-ink-0/90 backdrop-blur">
        <div className="mx-auto flex h-[calc(var(--pf-header-h)-1px)] w-full max-w-[var(--pf-shell-max)] items-center gap-2 px-3 sm:gap-3 sm:px-4 lg:gap-4">
          <Logo className="min-h-9 min-w-9 shrink-0 justify-center gap-2 sm:justify-start [&>img]:size-7 [&>span]:hidden [&>span]:text-[1.25rem] sm:[&>span]:inline" />
          <MarketSourceSwitch chainIds="wide" className="hidden shrink-0 sm:inline-flex" />
          <nav aria-label="Primary" className="hidden items-center lg:flex">
            {PRIMARY_NAV.map((n) => {
              const active = navActive(n.href, pathname);
              return (
                <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined} className="pf-nav-link">
                  {n.label}
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <GlobalSearch className="hidden w-44 md:block lg:w-52 xl:w-72" />
            <WalletButton />
            <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Menu">
                  <Menu className="size-4" />
                </Button>
              </SheetTrigger>
              <SheetContent side="right" className="pf-terminal pf-chrome w-72 gap-0 overflow-y-auto border-pf-line-strong bg-pf-ink-1 p-0 text-pf-fg-1">
                <SheetTitle className="sr-only">Navigation</SheetTitle>
                <div className="flex flex-col gap-5 px-4 pb-6 pt-14">
                  <GlobalSearch inline className="md:hidden" onNavigate={closeMenu} />
                  <div>
                    <p className="pf-t-micro mb-2 font-medium uppercase tracking-[0.1em] text-pf-fg-3">Market source</p>
                    <MarketSourceSwitch variant="stacked" onNavigate={closeMenu} />
                  </div>
                  <nav aria-label="Menu" className="flex flex-col border-t border-pf-line">
                    {ALL_NAV.map((n) => (
                      <Link
                        key={n.href}
                        href={n.href}
                        aria-current={navActive(n.href, pathname) ? "page" : undefined}
                        onClick={closeMenu}
                        className="pf-menu-link"
                      >
                        {n.label}
                      </Link>
                    ))}
                  </nav>
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </header>
    </>
  );
}

const MOBILE = [
  { href: TERMINAL_HOME_HREF, label: "Terminal", icon: LineChart },
  { href: "/agents", label: "Agents", icon: Bot },
  { href: "/markets", label: "Markets", icon: ArrowLeftRight },
  { href: "/portfolio", label: "Portfolio", icon: Briefcase },
  { href: "/docs", label: "Docs", icon: BookOpen },
];

// "Terminal" owns Discovery/terminal routes; "Markets" owns every native launchpad route (launch, creator, pairs, tokens).
function navActive(href: string, pathname: string) {
  if (href === TERMINAL_HOME_HREF) return activeMarketSource(pathname) === "terminal";
  if (href === "/markets") {
    return (
      pathname === "/markets" ||
      pathname.startsWith("/markets/") ||
      pathname.startsWith("/launch") ||
      pathname.startsWith("/creator") ||
      pathname.startsWith("/pairs") ||
      pathname.startsWith("/tokens")
    );
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function MobileNav() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Primary mobile"
      className="pf-terminal pf-chrome fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-pf-line bg-pf-ink-0/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
    >
      {MOBILE.map((m) => {
        const active = navActive(m.href, pathname);
        return (
          <Link key={m.href} href={m.href} aria-current={active ? "page" : undefined} className="pf-mnav-link">
            <m.icon className="size-4" aria-hidden="true" />
            {m.label}
          </Link>
        );
      })}
    </nav>
  );
}
