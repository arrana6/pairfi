/**
 * Wallet authentication is not trading authorization.
 * Connecting a wallet, completing SIWE, or recording consent cannot sign or
 * submit a trade while approval gates remain closed.
 */
import { identityIsAuthenticated } from "./consent";
import { LIVE_TRADING_ENABLED } from "./live-gate";

export type WalletAuthSnapshot = {
  authenticated?: boolean;
  connected?: boolean;
  address?: string | null;
};

export function walletAuthenticationAuthorizesTrading(_session: WalletAuthSnapshot | null): false {
  void LIVE_TRADING_ENABLED;
  return false;
}

export function authenticatedWalletSubject(address: string | null | undefined): {
  subjectKind: "wallet";
  subjectId: string;
} | null {
  if (!address || !identityIsAuthenticated("wallet", address)) return null;
  return { subjectKind: "wallet", subjectId: address };
}

export function consentRecordingRequiresWallet(address: string | null | undefined): boolean {
  return authenticatedWalletSubject(address) != null;
}
