/** Shared with the browser. This statement does not approve a live transaction. */
export const TRADING_SIWE_STATEMENT =
  "PairFi paper trading session for DEXOMO foundations. This signature records a server session for paper or demo actions only. It does not approve a live transaction, grant admin access, or authorize movement of real funds.";

/** Published Anvil account #0 address. Not a private key. Local demo sessions only. */
export const LOCAL_DEMO_WALLET = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";

export const AUTH_GAPS = [
  "This production line does not use Privy. A connected wagmi wallet is not server-side authorization.",
  "Admin SIWE sessions are not trading sessions and are not accepted here.",
  "A checkbox is not stored unless this verified session submits it.",
  "The local demo session, when shown, is not a wallet signature. It exists only on chain 31337 with the dev-wallet flag.",
];
