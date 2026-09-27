"use client";

import { ConnectButton, useAccountModal, useConnectModal } from "@rainbow-me/rainbowkit";
import { Wallet, AlertTriangle, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { shortAddress } from "@/lib/format";
import { activeChain } from "@/lib/chain/config";
import { devWalletEnabled } from "@/lib/wagmi";
import { usePathname } from "next/navigation";
import { isAdminPath } from "@/lib/wallet/policy";
import { useConnect } from "wagmi";

function DevWalletButton() {
  const { connectors, connect, isPending } = useConnect();
  const dev = connectors.find((c) => c.id === "pairfi-dev-wallet");
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => dev && connect({ connector: dev })}
      disabled={isPending || !dev}
      title="Local Anvil account #0 — development only"
    >
      Dev wallet
    </Button>
  );
}

export function ExternalAnotherWalletButton({ onOpen }: { onOpen?: () => void }) {
  const { openConnectModal } = useConnectModal();
  const { openAccountModal } = useAccountModal();
  const open = openConnectModal ?? openAccountModal;
  return (
    <Button variant="outline" className="w-full" disabled={!open} onClick={() => { onOpen?.(); open?.(); }}>
      Connect another wallet
    </Button>
  );
}

export function ExternalWalletButton({
  compact = false,
  connectLabel = "Connect Wallet",
  switchLabel,
  fullWidth = false,
}: {
  compact?: boolean;
  connectLabel?: string;
  /** When connected, open the account modal to switch or disconnect. */
  switchLabel?: string;
  fullWidth?: boolean;
}) {
  const admin = isAdminPath(usePathname());
  return (
    <ConnectButton.Custom>
      {({ account, chain, openAccountModal, openChainModal, openConnectModal, mounted }) => {
        const ready = mounted;
        const connected = ready && account && chain;
        if (!ready || !connected) {
          return (
            <span className={fullWidth ? "flex w-full flex-col gap-2" : "flex items-center gap-1.5"}>
              {devWalletEnabled && !admin && (ready ? <DevWalletButton /> : (
                <Button size="sm" variant="outline" disabled>
                  Dev wallet
                </Button>
              ))}
              <Button size="sm" onClick={ready ? openConnectModal : undefined} disabled={!ready} className={fullWidth ? "w-full font-medium" : "font-medium"}>
                <Wallet className="size-3.5" />
                {connectLabel}
              </Button>
            </span>
          );
        }
        if (switchLabel) {
          return (
            <Button size="sm" variant="outline" onClick={openAccountModal} className="font-medium">
              {switchLabel}
            </Button>
          );
        }
        if (chain.unsupported || chain.id !== activeChain.id) {
          return (
            <Button size="sm" variant="destructive" onClick={openChainModal}>
              <AlertTriangle className="size-3.5" />
              {compact ? "Wrong network" : `Switch to ${activeChain.name}`}
            </Button>
          );
        }
        return (
          <Button size="sm" variant="outline" onClick={openAccountModal} className="mono tabular">
            <span className="size-2 rounded-full bg-emerald-400" />
            {shortAddress(account.address)}
            <ChevronDown className="size-3 opacity-60" />
          </Button>
        );
      }}
    </ConnectButton.Custom>
  );
}
