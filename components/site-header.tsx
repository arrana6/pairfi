"use client";

import Link from "next/link";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Menu, LineChart, Bot, ArrowLeftRight, Rocket, Briefcase, Ellipsis } from "lucide-react";
import { WalletButton } from "@/components/wallet-button";
import { GlobalSearch } from "@/components/global-search";
import { Logo } from "@/components/logo";
import { PreviewState, previewKindFromConfig } from "@/components/preview-state";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from "@/components/ui/sheet";
import { useConfig } from "@/hooks/use-api";
import { TERMINAL_HOME_HREF } from "@/components/terminal-ui/market-source";
import { activeChain, isTestnet } from "@/lib/chain/config";
import { MOBILE_TAB_NAV, PRESERVED_ROUTES, SHELL_NAV, activeShellNav, isNativeMarketPath, type ShellNavId } from "@/lib/product/shell-nav";

if (SHELL_NAV.find((item) => item.id === "terminal")?.href !== TERMINAL_HOME_HREF) {
  throw new Error("Terminal navigation must use TERMINAL_HOME_HREF");
}

export { Logo } from "@/components/logo";

const ICONS: Record<ShellNavId, typeof LineChart> = {
  terminal: LineChart,
  agents: Bot,
  markets: ArrowLeftRight,
  launchpad: Rocket,
  portfolio: Briefcase,
  more: Ellipsis,
};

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
  const { data: config } = useConfig();
  const paused = config?.protocol?.tradingPaused || config?.protocol?.launchesPaused;
  const onTerminal = activeShellNav(pathname) === "terminal";
  const onNativeMarkets = isNativeMarketPath(pathname);
  const showTestnet = isTestnet && !onTerminal;
  const liveData = config?.dataMode === "live";
  const preview = previewKindFromConfig(config);
  const closeMenu = () => setMenuOpen(false);

  return (
    <>
      <a href="#content" className="pf-skip">
        Skip to content
      </a>
      <div className="pf-terminal pf-chrome">
        {onTerminal && (
          <Banner tone="info">
            Robinhood Chain · 4663 · Discovery only{liveData ? " · Live" : ""} · Indexed historical data. Not verified live liquidity.
          </Banner>
        )}
        {onNativeMarkets && config?.nativeAvailable === false ? (
          <Banner tone="warn">{config.nativeUnavailableReason ?? "DEXOMO native 46630 data is not configured."}</Banner>
        ) : null}
        {showTestnet && (
          <Banner tone="warn">
            DEXOMO TESTNET BETA · {activeChain.name} · {activeChain.id} · Test assets only. Navigation does not change the wallet network.
          </Banner>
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
        <div className="mx-auto flex h-[calc(var(--pf-header-h)-1px)] w-full max-w-[var(--pf-shell-max)] items-center gap-2 px-3 sm:gap-3 sm:px-4">
          <Logo className="min-h-9 shrink-0" />
          <nav aria-label="Primary" className="pf-nav-scroll hidden lg:block" onKeyDown={moveFocus}>
            <div className="flex w-max items-center">
              {SHELL_NAV.map((item) => {
                const active = activeShellNav(pathname) === item.id;
                return (
                  <Link key={item.id} href={item.href} aria-current={active ? "page" : undefined} className="pf-nav-link">
                    {item.label}
                  </Link>
                );
              })}
            </div>
          </nav>
          <div className="ml-auto flex min-w-0 shrink-0 items-center gap-2">
            <GlobalSearch className="hidden w-32 sm:block md:w-40 lg:w-44 xl:w-64" />
            <WalletButton />
            <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="min-h-11 min-w-11 lg:hidden" aria-label="Menu">
                  <Menu className="size-4" />
                </Button>
              </SheetTrigger>
              <SheetContent side="right" className="pf-terminal pf-chrome w-72 gap-0 overflow-y-auto border-pf-line-strong bg-pf-ink-1 p-0 text-pf-fg-1">
                <SheetTitle className="sr-only">Navigation</SheetTitle>
                <div className="flex flex-col gap-5 px-4 pb-6 pt-14">
                  <GlobalSearch inline className="sm:hidden" onNavigate={closeMenu} />
                  <nav aria-label="Menu" className="flex flex-col border-t border-pf-line" onKeyDown={moveFocus}>
                    {SHELL_NAV.map((item) => (
                      <Link
                        key={item.id}
                        href={item.href}
                        aria-current={activeShellNav(pathname) === item.id ? "page" : undefined}
                        onClick={closeMenu}
                        className="pf-menu-link"
                      >
                        {item.label}
                      </Link>
                    ))}
                  </nav>
                  <div>
                    <p className="pf-t-xs mb-2 font-medium text-pf-fg-3">Also available</p>
                    <nav aria-label="Preserved routes" className="flex flex-col border-t border-pf-line">
                      {PRESERVED_ROUTES.map((route) => (
                        <Link key={route.href} href={route.href} onClick={closeMenu} className="pf-menu-link">
                          {route.label}
                        </Link>
                      ))}
                    </nav>
                  </div>
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </header>
    </>
  );
}

export function MobileNav() {
  const pathname = usePathname();
  const current = activeShellNav(pathname);
  return (
    <nav aria-label="Primary mobile" className="pf-terminal pf-chrome pf-mnav" onKeyDown={moveFocus}>
      {MOBILE_TAB_NAV.map((item) => {
        const Icon = ICONS[item.id];
        const active = current === item.id;
        return (
          <Link key={item.id} href={item.href} aria-current={active ? "page" : undefined} aria-label={item.label} className="pf-mnav-link">
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            <span className="pf-mnav-label">{item.shortLabel}</span>
          </Link>
        );
      })}
    </nav>
  );
}

function moveFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
  const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>(":scope > a, :scope > div > a")];
  const index = links.indexOf(document.activeElement as HTMLAnchorElement);
  if (index < 0) return;
  event.preventDefault();
  const next =
    event.key === "Home" ? 0 : event.key === "End" ? links.length - 1 : event.key === "ArrowRight" ? (index + 1) % links.length : (index - 1 + links.length) % links.length;
  links[next]?.focus();
}
