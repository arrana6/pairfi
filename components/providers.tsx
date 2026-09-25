"use client";
import { Component, lazy, Suspense, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { ExternalProviders } from "@/components/wallet/external-providers";
import { isAdminPath } from "@/lib/wallet/policy";
const SocialProviders = lazy(() => import("@/components/wallet/privy-providers"));
class WalletBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}
export function Providers({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [externalOnly, setExternalOnly] = useState(false);
  const admin = isAdminPath(path);
  const fallback = <ExternalProviders key={admin ? "admin" : "public"} admin={admin}>{children}</ExternalProviders>;
  // Admin only gets native external connectors and the existing SIWE/role checks.
  if (admin || externalOnly || !process.env.NEXT_PUBLIC_PRIVY_APP_ID) return fallback;
  return (
    <WalletBoundary fallback={fallback}>
      <Suspense fallback={fallback}>
        <SocialProviders onFallback={() => setExternalOnly(true)}>{children}</SocialProviders>
      </Suspense>
    </WalletBoundary>
  );
}
