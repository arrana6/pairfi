"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount, useSwitchChain } from "wagmi";
import {
  LayoutDashboard,
  LineChart,
  Coins,
  Percent,
  Droplets,
  Landmark,
  Shield,
  ShieldAlert,
  Radar,
  FileCode2,
  Users,
  Vote,
  ScrollText,
  ClipboardCheck,
  Siren,
  Settings,
  LogOut,
  Menu,
} from "lucide-react";
import { useAdminSession } from "@/hooks/use-admin";
import { useConfig } from "@/hooks/use-api";
import { WalletButton } from "@/components/wallet-button";
import { BrandMark } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/status-badge";
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from "@/components/ui/sheet";
import { shortAddress } from "@/lib/format";
import { activeChain } from "@/lib/chain/config";
import {
  adminIdentityVisible,
  adminSidebarVisible,
  formatAdminWalletPreview,
} from "@/lib/admin/portal-gate";
import { cn } from "@/lib/utils";

type NavItem = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  danger?: boolean;
  /** On-chain roles that may open this page. Super Admin always sees every item. `"all"` = any signed-in admin. */
  roles: "all" | "super" | string[];
};

const NAV: NavItem[] = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard, roles: "all" },
  { href: "/admin/markets", label: "Markets", icon: LineChart, roles: ["ASSET_MANAGER_ROLE", "RISK_MANAGER_ROLE", "OPERATIONS_ROLE"] },
  { href: "/admin/assets", label: "Assets", icon: Coins, roles: ["ASSET_MANAGER_ROLE", "RISK_MANAGER_ROLE"] },
  { href: "/admin/fees", label: "Fees", icon: Percent, roles: ["FEE_MANAGER_ROLE"] },
  { href: "/admin/liquidity", label: "Liquidity", icon: Droplets, roles: ["OPERATIONS_ROLE", "ASSET_MANAGER_ROLE"] },
  { href: "/admin/treasury", label: "Treasury", icon: Landmark, roles: ["TREASURY_MANAGER_ROLE"] },
  { href: "/admin/risk", label: "Risk", icon: ShieldAlert, roles: ["RISK_MANAGER_ROLE"] },
  { href: "/agents/review", label: "Agents review", icon: ClipboardCheck, roles: ["ASSET_MANAGER_ROLE"] },
  { href: "/admin/oracles", label: "Oracles", icon: Radar, roles: ["RISK_MANAGER_ROLE", "ASSET_MANAGER_ROLE"] },
  { href: "/admin/contracts", label: "Contracts", icon: FileCode2, roles: "super" },
  { href: "/admin/users", label: "Users", icon: Users, roles: ["OPERATIONS_ROLE"] },
  { href: "/admin/roles", label: "Roles", icon: Shield, roles: "all" },
  { href: "/admin/governance", label: "Governance", icon: Vote, roles: "super" },
  { href: "/admin/audit", label: "Audit Logs", icon: ScrollText, roles: "all" },
  { href: "/admin/emergency", label: "Emergency", icon: Siren, danger: true, roles: ["EMERGENCY_ROLE"] },
  { href: "/admin/settings", label: "Settings", icon: Settings, roles: "super" },
];

function canSeeNav(item: NavItem, onChain: Record<string, boolean> | undefined) {
  if (onChain?.DEFAULT_ADMIN_ROLE) return true;
  if (item.roles === "all") return true;
  if (item.roles === "super") return false;
  return item.roles.some((role) => onChain?.[role]);
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const {
    me,
    loading,
    portalGate,
    portalUnlocked,
    signIn,
    signOut,
    loginError,
    walletReady,
    walletClientLoading,
    connectedAddress,
  } = useAdminSession();
  const { isConnected } = useAccount();
  const { switchChain, isPending: switchingChain, error: switchError } = useSwitchChain();
  const { data: config } = useConfig();
  const showIdentity = adminIdentityVisible(portalGate);
  const showSidebar = adminSidebarVisible(portalGate);

  if (loading || portalGate === "LOADING") {
    return (
      <div className="grid min-h-screen place-items-center text-sm text-muted-foreground" data-admin-gate="LOADING">
        Checking admin session…
      </div>
    );
  }

  if (portalGate === "WRONG_CHAIN") {
    return (
      <div className="grid min-h-screen place-items-center bg-grid p-4" data-admin-gate="WRONG_CHAIN">
        <div className="w-full max-w-md space-y-4 rounded-md border bg-card p-6">
          <h1 className="text-lg font-semibold">Switch admin network</h1>
          <p className="text-sm text-muted-foreground">Admin access requires Robinhood Chain Testnet (46630). Switch networks to continue.</p>
          <Button onClick={() => switchChain({ chainId: 46630 })} disabled={switchingChain}>Switch to Robinhood Chain Testnet</Button>
          {switchError && <p className="text-xs text-rose-300">Network switch failed. Select Robinhood Chain Testnet (46630) in your wallet.</p>}
          <WalletButton switchLabel="Switch wallet" />
        </div>
      </div>
    );
  }

  if (portalGate === "SESSION_LOCKED_WALLET_DISCONNECTED") {
    const sessionWallet = me?.wallet ? formatAdminWalletPreview(me.wallet) : "";
    return (
      <div className="grid min-h-screen place-items-center bg-grid p-4" data-admin-gate="SESSION_LOCKED_WALLET_DISCONNECTED">
        <div className="w-full max-w-md rounded-md border bg-card p-6">
          <div className="flex items-center gap-2">
            <BrandMark size={36} />
            <h1 className="text-lg font-semibold tracking-tight">PairFi Admin</h1>
          </div>
          <h2 className="mt-5 text-base font-semibold tracking-tight">Admin session locked</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Connect the wallet associated with this admin session to continue.
          </p>
          {sessionWallet && (
            <p className="mt-3 rounded border bg-white/[0.02] p-2 text-xs">
              Session wallet: <span className="mono">{sessionWallet}</span>
            </p>
          )}
          <div className="mt-5 flex flex-col gap-2">
            <WalletButton />
            <Button variant="outline" onClick={() => signOut.mutate()} disabled={signOut.isPending}>
              {signOut.isPending ? "Signing out…" : "Sign out"}
            </Button>
          </div>
          <p className="mt-4 text-[11px] text-muted-foreground">
            Chain: {activeChain.name} ({activeChain.id}). The admin session expires after eight hours or when you sign out; reconnecting the same wallet unlocks the portal without a new signature.
          </p>
          <Link href="/" className="mt-3 inline-block text-xs text-primary hover:underline">
            Back to public app
          </Link>
        </div>
      </div>
    );
  }

  if (portalGate === "SESSION_WALLET_MISMATCH") {
    const sessionWallet = me?.wallet ? formatAdminWalletPreview(me.wallet) : "";
    const connected = connectedAddress ? formatAdminWalletPreview(connectedAddress) : "";
    return (
      <div className="grid min-h-screen place-items-center bg-grid p-4" data-admin-gate="SESSION_WALLET_MISMATCH">
        <div className="w-full max-w-md rounded-md border bg-card p-6">
          <div className="flex items-center gap-2">
            <BrandMark size={36} />
            <h1 className="text-lg font-semibold tracking-tight">PairFi Admin</h1>
          </div>
          <h2 className="mt-5 text-base font-semibold tracking-tight">Wallet mismatch</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Sign out and authenticate with the connected wallet to continue.
          </p>
          <div className="mt-3 space-y-2 rounded border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
            {sessionWallet && (
              <p>
                This admin session belongs to: <span className="mono">{sessionWallet}</span>
              </p>
            )}
            {connected && (
              <p>
                Connected wallet: <span className="mono">{connected}</span>
              </p>
            )}
          </div>
          <div className="mt-5 flex flex-col gap-2">
            <Button variant="outline" onClick={() => signOut.mutate()} disabled={signOut.isPending}>
              {signOut.isPending ? "Signing out…" : "Sign out"}
            </Button>
            <WalletButton switchLabel="Switch wallet" />
          </div>
          <Link href="/" className="mt-3 inline-block text-xs text-primary hover:underline">
            Back to public app
          </Link>
        </div>
      </div>
    );
  }

  if (portalGate === "UNAUTHENTICATED" || !portalUnlocked) {
    return (
      <div className="grid min-h-screen place-items-center bg-grid p-4" data-admin-gate="UNAUTHENTICATED">
        <div className="w-full max-w-md rounded-md border bg-card p-6">
          <div className="flex items-center gap-2">
            <BrandMark size={36} />
            <h1 className="text-lg font-semibold tracking-tight">PairFi Admin</h1>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            Protocol control center. Sign in with an authorized admin wallet. Every on-chain action still requires the corresponding role in the ProtocolAccessManager contract — the portal never bypasses it.
          </p>
          <div className="mt-5 flex flex-col gap-2">
            <WalletButton />
            <Button
              onClick={() => signIn.mutate()}
              disabled={!isConnected || !walletReady || signIn.isPending}
            >
              {signIn.isPending
                ? "Waiting for signature…"
                : isConnected && walletClientLoading
                  ? "Preparing wallet…"
                  : "Sign in with wallet"}
            </Button>
            {isConnected && !walletReady && !walletClientLoading && (
              <p className="text-xs text-rose-300">Unable to request wallet signature. Reconnect the wallet and try again.</p>
            )}
            {loginError && <p className="text-xs text-rose-300">{loginError}</p>}
            {connectedAddress && (
              <p className="text-[11px] text-muted-foreground">
                Connected {connectedAddress.slice(0, 6)}…{connectedAddress.slice(-4)} · sign-in requests a signature, not a transaction.
              </p>
            )}
          </div>
          <p className="mt-4 text-[11px] text-muted-foreground">
            Chain: {activeChain.name} ({activeChain.id}). Access requires a wallet signature and a current on-chain admin role. Profile labels and social sign-in grant no permissions.
          </p>
          <Link href="/" className="mt-3 inline-block text-xs text-primary hover:underline">
            Back to public app
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen" data-admin-gate="AUTHENTICATED_AND_MATCHED">
      {showSidebar && (
        <aside className="hidden w-56 shrink-0 flex-col border-r bg-sidebar lg:flex">
          <SidebarContent me={me} onSignOut={() => signOut.mutate()} />
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 items-center gap-3 border-b bg-background/80 px-4 backdrop-blur">
          {showSidebar && (
            <Sheet>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon-sm" className="lg:hidden">
                  <Menu className="size-4" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-60 p-0">
                <SheetTitle className="sr-only">Admin navigation</SheetTitle>
                <SidebarContent me={me} onSignOut={() => signOut.mutate()} />
              </SheetContent>
            </Sheet>
          )}
          <ProtocolHealth paused={config?.protocol} />
          <div className="ml-auto flex items-center gap-2">
            {showIdentity && (
              <div className="hidden items-center gap-1 md:flex">
                {me?.roles?.map((r) => (
                  <Pill key={r} tone={r === "SUPER_ADMIN" ? "violet" : "neutral"}>
                    {r}
                  </Pill>
                ))}
              </div>
            )}
            <WalletButton compact />
          </div>
        </header>
        <main className="flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}

function SidebarContent({ me, onSignOut }: { me: { wallet?: string; label?: string | null; onChainRoles?: Record<string, boolean> } | undefined; onSignOut: () => void }) {
  const pathname = usePathname();
  const held = Object.entries(me?.onChainRoles ?? {}).filter(([, v]) => v).map(([k]) => k.replace("_ROLE", ""));
  return (
    <>
      <div className="flex h-12 items-center gap-2 border-b px-4">
        <BrandMark size={32} />
        <span className="text-sm font-semibold tracking-wide">
          PAIRFI <span className="text-muted-foreground">ADMIN</span>
        </span>
      </div>
      <nav className="flex-1 space-y-0.5 p-2">
        {NAV.filter((n) => canSeeNav(n, me?.onChainRoles)).map((n) => {
          const active = n.href === "/admin" ? pathname === "/admin" : pathname.startsWith(n.href);
          return (
            <Link
              key={n.href}
              href={n.href}
              className={cn(
                "flex items-center gap-2 rounded px-2.5 py-1.5 text-sm text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
                active && "bg-sidebar-accent text-foreground",
                n.danger && "text-rose-300/80 hover:text-rose-200",
              )}
            >
              <n.icon className="size-4" />
              {n.label}
            </Link>
          );
        })}
      </nav>
      <div className="border-t p-3 text-xs">
        <p className="font-medium">{me?.label ?? "Admin"}</p>
        <p className="mono text-muted-foreground">{me?.wallet ? shortAddress(me.wallet, 6) : ""}</p>
        <p className="mt-2 text-[10px] uppercase tracking-wider text-muted-foreground">On-chain roles</p>
        <div className="mt-1 flex flex-wrap gap-1">
          {held.length ? held.map((r) => <Pill key={r} tone="green">{r === "DEFAULT_ADMIN" ? "SUPER_ADMIN" : r}</Pill>) : <span className="text-muted-foreground">none — read-only</span>}
        </div>
        <Button variant="ghost" size="sm" className="mt-3 w-full justify-start" onClick={onSignOut}>
          <LogOut className="size-3.5" /> Sign out
        </Button>
      </div>
    </>
  );
}

function ProtocolHealth({ paused }: { paused?: { launchesPaused: boolean; tradingPaused: boolean; assetRegistryPaused: boolean } | null }) {
  const anyPaused = paused && (paused.launchesPaused || paused.tradingPaused || paused.assetRegistryPaused);
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className={cn("size-2 rounded-full", anyPaused ? "bg-rose-400" : "bg-emerald-400")} />
      <span className="font-medium">Protocol {anyPaused ? "PARTIALLY PAUSED" : "ACTIVE"}</span>
      <span className="hidden text-muted-foreground md:inline">· {activeChain.name}</span>
    </div>
  );
}
