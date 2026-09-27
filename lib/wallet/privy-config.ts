/** V1 social login. Apple is not offered. */
export const V1_LOGIN_METHODS = ["google", "email"] as const;
export type V1LoginMethod = (typeof V1_LOGIN_METHODS)[number];

/**
 * Google OAuth completes on Privy's callback. PairFi does not receive OAuth tokens
 * and does not request Gmail, Drive, Calendar, Contacts, or other Google API scopes.
 */
export const PRIVY_OAUTH_CALLBACK = "https://auth.privy.io/api/v1/oauth/callback";
export const PRIVY_RETURN_OAUTH_TOKENS = false;

export const PRIVY_WALLET_LIST = ["metamask", "rabby_wallet", "detected_ethereum_wallets", "wallet_connect"] as const;
export type PrivyWalletListEntry = (typeof PRIVY_WALLET_LIST)[number];

export const PRIVY_APPEARANCE = {
  theme: "dark" as const,
  accentColor: "#6ba3ba" as const,
  walletChainType: "ethereum-only" as const,
  /** Mutable copy for Privy; source of truth stays the readonly tuple. */
  walletList: [...PRIVY_WALLET_LIST],
};

export const PRIVY_EMBEDDED_WALLETS = {
  ethereum: { createOnLogin: "all-users" as const },
  showWalletUIs: true,
};

export const FORBIDDEN_GOOGLE_API_SCOPES = ["gmail", "drive", "calendar", "contacts"] as const;

export function isAllowedPrivyWallet(wallet: string): wallet is PrivyWalletListEntry {
  return (PRIVY_WALLET_LIST as readonly string[]).includes(wallet);
}
