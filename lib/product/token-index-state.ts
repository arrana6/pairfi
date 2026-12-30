export type TokenIndexView = "invalid-address" | "unavailable" | "not-indexed" | "ready";

/**
 * A completed catalog miss is the only "not indexed" result.
 * Transport, database, and other API failures stay "unavailable".
 * Chain lookup is off, so neither view decides whether a contract exists.
 */
export function tokenIndexView(input: {
  addressShape: boolean;
  error: boolean;
  errorCode?: string | null;
  hasRecord: boolean;
}): TokenIndexView {
  if (!input.addressShape) return "invalid-address";
  if (input.error) {
    return input.errorCode === "TOKEN_NOT_INDEXED" ? "not-indexed" : "unavailable";
  }
  return input.hasRecord ? "ready" : "not-indexed";
}

export function tokenIndexMessage(view: Exclude<TokenIndexView, "ready">): string {
  if (view === "invalid-address") return "That value is not a 20-byte token address.";
  if (view === "not-indexed") {
    return "No indexed DEXOMO token record for this address. Chain lookup is off, so this page is not saying the contract is absent.";
  }
  return "The token index is unavailable. That is not a lookup result for this address. Chain lookup is off, so contract existence stays unknown.";
}
