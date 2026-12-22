"use client";

import Link from "next/link";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { useAccount, useSwitchChain } from "wagmi";
import { ChevronDown, Copy, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { ExternalWalletButton } from "@/components/wallet/external-wallet-button";
import { CreatorAccountLinks } from "@/components/creator-account-links";
import { useWalletSession } from "@/components/wallet/session";
import { isAdminPath, walletError } from "@/lib/wallet/policy";
import { activeChain, explorerUrl } from "@/lib/chain/config";
import { shortAddress } from "@/lib/format";

export function WalletButton(props: { compact?: boolean; connectLabel?: string; switchLabel?: string }) {
  const path = usePathname();
  const session = useWalletSession();
  const { address, chainId, isConnected } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const [open, setOpen] = useState(false);
  const [receive, setReceive] = useState(false);
  const [security, setSecurity] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  if (isAdminPath(path)) return <ExternalWalletButton {...props} />;
  if (!session && isConnected) return <ExternalWalletButton {...props} />;
  const connected = isConnected && address && (!session || session.selectedAddress?.toLowerCase() === address.toLowerCase());
  const walletMismatch = Boolean(isConnected && address && session && session.selectedAddress?.toLowerCase() !== address.toLowerCase());
  const embedded = session?.wallets.find((wallet) => wallet.address.toLowerCase() === address?.toLowerCase())?.embedded;
  const wrongNetwork = connected && chainId !== activeChain.id;
  const explorer = address && (chainId === 46630 || chainId === 4663 || chainId === activeChain.id) ? explorerUrl("address", address, chainId) : null;
  const closeFor = (action: () => void) => { setOpen(false); action(); };
  async function copy() {
    try { await navigator.clipboard.writeText(address!); setNotice("Address copied."); }
    catch { setNotice("Copy unavailable. Select and copy the address below."); setReceive(true); }
  }
  return (
    <>
      <Button size="sm" variant={connected ? "outline" : "default"} className="h-11" onClick={() => { setNotice(null); setOpen(true); }}>
        {connected ? <><span className="size-2 rounded-full bg-emerald-400" />{props.switchLabel ?? shortAddress(address)}<ChevronDown className="size-3" /></> : walletMismatch ? "Choose wallet" : session?.busy ? "Signing in…" : "Sign In"}
      </Button>
      {session?.error && !open && <span role="alert" className="max-w-48 text-xs text-amber-300">Account action interrupted. Open Sign In to retry.</span>}
      <Dialog open={open} onOpenChange={(value) => { setOpen(value); if (!value) { setReceive(false); setSecurity(false); } }}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogTitle>{connected ? "Your DEXOMO account" : "Welcome to DEXOMO"}</DialogTitle>
          <DialogDescription>{connected ? "Connected wallet for this session. Trading stays locked unless a market and this preview allow it." : walletMismatch ? "A wallet is connected, but it is not the selected account for this session." : "Sign in to get your wallet. Explore markets anytime."}</DialogDescription>
          {connected ? (
            <div className="space-y-3">
              <p className="break-all rounded-md border p-3 font-mono text-xs" data-testid="active-wallet-address">{address}</p>
              <p className="text-xs text-muted-foreground">{embedded ? "Embedded wallet" : "External wallet"} · {chainId === 4663 ? "Robinhood Mainnet · discovery only" : `${activeChain.name} · ${chainId}`}</p>
              {wrongNetwork && <Button className="w-full" variant="destructive" onClick={async () => { try { await switchChainAsync({ chainId: activeChain.id }); setNotice(null); } catch (error) { setNotice(walletError(error)); } }}>Switch to {activeChain.name}</Button>}
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" onClick={copy}><Copy className="size-3" />Copy address</Button>
                {explorer && <Button variant="outline" asChild><a href={explorer} target="_blank" rel="noopener noreferrer">View explorer</a></Button>}
                <Button variant="outline" asChild><Link href="/portfolio" onClick={() => setOpen(false)}>Portfolio</Link></Button>
                <Button variant="outline" onClick={() => setReceive(!receive)}>Receive / deposit</Button>
              </div>
              <CreatorAccountLinks wallet={address} onNavigate={() => setOpen(false)} />
              {receive && <p className="rounded border p-3 text-xs">Receive at the address above on {activeChain.name}. DEXOMO actions currently use testnet assets on 46630. Do not send mainnet funds for testnet trading.</p>}
              <Button className="w-full" variant="outline" onClick={() => session && closeFor(session.connect)}>Connect another wallet</Button>
              {session && session.wallets.length > 1 && <div className="space-y-2"><p className="text-xs">Select active wallet</p>{session.wallets.map((wallet) => <Button key={wallet.address} variant={wallet.address.toLowerCase() === address.toLowerCase() ? "secondary" : "outline"} className="w-full text-xs" onClick={() => void session.select(wallet.address)}>{wallet.embedded ? "Embedded" : "External"} · Use {shortAddress(wallet.address)}</Button>)}</div>}
              {embedded && <Button className="w-full" variant="outline" onClick={() => setSecurity(!security)}><ShieldCheck className="size-3" />Wallet security / backup</Button>}
              {security && <div className="space-y-2 rounded border p-3 text-xs"><p>Privy manages your backup in its secure window. Set up multi-factor authentication first; verification is required before export. DEXOMO cannot read your wallet keys.</p><Button variant="outline" className="w-full" onClick={() => session && closeFor(() => void session.security())}>Continue to secure backup</Button></div>}
              <Button className="w-full" variant="outline" disabled={session?.busy} onClick={() => void session?.logout()}>Sign out</Button>
            </div>
          ) : (
            <div className="space-y-3">
              {(["google", "email"] as const).map((method) => <Button key={method} className="w-full" variant="outline" disabled={!session?.ready || session.busy} onClick={() => session && closeFor(() => session.login(method))}>Continue with {method[0].toUpperCase() + method.slice(1)}</Button>)}
              {!session && <p className="text-xs text-muted-foreground">Social sign-in is unavailable. You can still connect an existing wallet and browse markets.</p>}
              {!session && process.env.NEXT_PUBLIC_PRIVY_APP_ID && <Button variant="ghost" className="w-full" onClick={() => window.location.reload()}>Retry social sign-in</Button>}
              {session && !session.ready && <p className="text-xs text-muted-foreground">Sign-in is starting. If it doesn’t respond, use the independent wallet connection below.</p>}
              {session?.authenticated && !connected && <p className="text-xs">Signed in. Your wallet may still be loading. Reopen sign-in to retry, or connect an existing wallet below.</p>}
              <div className="border-t pt-3">
                {session ? <Button variant="outline" className="w-full" disabled={!session.ready} onClick={() => closeFor(session.connect)}>Connect existing wallet</Button> : <ExternalWalletButton connectLabel="Connect existing wallet" />}
              </div>
              {(session?.authenticated || session?.signOutIncomplete) && <Button variant="ghost" className="w-full" disabled={session.busy} onClick={() => void session.logout()}>{session.signOutIncomplete ? "Retry sign out" : "Sign out"}</Button>}
            </div>
          )}
          {(notice || session?.error) && <p role="alert" className="text-xs text-amber-300">{notice || session?.error}</p>}
          <p className="text-[11px] text-muted-foreground">DEXOMO transactions: {activeChain.name} ({activeChain.id}). Robinhood Mainnet (4663) is planned and is not an active V1 market.</p>
          {connected && session && <Button variant="ghost" size="sm" onClick={() => closeFor(session.fallback)}>Use independent external wallet connection</Button>}
        </DialogContent>
      </Dialog>
    </>
  );
}
