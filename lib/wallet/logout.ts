/** DEXOMO's own wallet session. Admin connector storage and Privy embedded-wallet keys stay untouched. */

export const PAIRFI_SIGNED_OUT_KEY = "pairfi.wallet.signed-out";

const PUBLIC_WAGMI_PREFIXES = ["pairfi.public-wallet", "pairfi.external"] as const;

export type PairFiWalletStore = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
};

export type LogoutWallet = {
  address: string;
  embedded: boolean;
  disconnect: () => void | Promise<void>;
};

export function isPairFiSignedOut(storage: Pick<PairFiWalletStore, "getItem">): boolean {
  return storage.getItem(PAIRFI_SIGNED_OUT_KEY) === "signed-out";
}

const sessionListeners = new Set<() => void>();

export function subscribePairFiWalletSession(listener: () => void) {
  sessionListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === PAIRFI_SIGNED_OUT_KEY) listener();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    sessionListeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

function emitPairFiWalletSession() {
  for (const listener of sessionListeners) listener();
}

export function markPairFiSignedOut(storage: Pick<PairFiWalletStore, "setItem">) {
  storage.setItem(PAIRFI_SIGNED_OUT_KEY, "signed-out");
  emitPairFiWalletSession();
}

export function resumePairFiWalletSession(storage: Pick<PairFiWalletStore, "removeItem">) {
  storage.removeItem(PAIRFI_SIGNED_OUT_KEY);
  emitPairFiWalletSession();
}

export function pairFiWalletSessionMode(storage: Pick<PairFiWalletStore, "getItem">): "signed-out" | "active" {
  return isPairFiSignedOut(storage) ? "signed-out" : "active";
}

/** Remembered addresses stay hidden until the user signs in or connects again. */
export function rememberedWallets<T>(wallets: T[], signedOut: boolean): T[] {
  return signedOut ? [] : wallets;
}

export function isPublicPairFiWalletKey(key: string): boolean {
  if (key.startsWith("pairfi.admin")) return false;
  return PUBLIC_WAGMI_PREFIXES.some((prefix) => key === prefix || key.startsWith(`${prefix}.`));
}

export function clearPairFiWalletCache(storage: PairFiWalletStore) {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && isPublicPairFiWalletKey(key)) keys.push(key);
  }
  for (const key of keys) storage.removeItem(key);
}

export function embeddedAddressFromAccounts(
  accounts: { type: string; walletClientType?: string; chainType?: string; address?: string }[],
): string | null {
  const wallet = accounts.find((account) => account.type === "wallet" && account.walletClientType === "privy" && account.chainType === "ethereum" && account.address);
  return wallet?.address ?? null;
}

/**
 * Full DEXOMO logout. Embedded wallets are left for Privy to restore on the next Google/email login.
 * External connectors are disconnected only from this app.
 */
export async function signOutPairFi(input: {
  wallets: LogoutWallet[];
  disconnectWagmi: () => Promise<void>;
  logoutPrivy: () => Promise<void>;
  clearSelection: () => void;
  clearQueries: () => void;
  local: PairFiWalletStore;
  session?: PairFiWalletStore;
}) {
  input.clearSelection();
  markPairFiSignedOut(input.local);
  input.clearQueries();
  clearPairFiWalletCache(input.local);
  if (input.session) clearPairFiWalletCache(input.session);
  const results = await Promise.allSettled([
    ...input.wallets.filter((wallet) => !wallet.embedded).map(async (wallet) => wallet.disconnect()),
    Promise.resolve().then(input.disconnectWagmi),
    Promise.resolve().then(input.logoutPrivy),
  ]);
  if (results.some((result) => result.status === "rejected")) {
    throw new Error("Sign-out could not fully finish. Please try again.");
  }
}
