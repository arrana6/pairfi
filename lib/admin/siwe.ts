import { getAddress, type Address, type Hex } from "viem";
import { createSiweMessage } from "viem/siwe";

export const ADMIN_SIWE_STATEMENT =
  "Sign in to the PairFi admin control center. This signature does not send a transaction.";

export const ADMIN_NONCE_PATTERN = /^[a-zA-Z0-9]{8,}$/;

export type AdminWalletSigner = {
  signMessage: (args: { account: Address; message: string }) => Promise<Hex>;
};

export type HeaderLike = { get(name: string): string | null };

export type PortalAdminRecord = {
  wallet: string;
  active: boolean;
  roles: string[];
};

export type PortalAdminDecision =
  | { ok: true; wallet: string; roles: string[] }
  | { ok: false; status: 403; message: string };

export class AdminLoginError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = "AdminLoginError";
  }
}

export function normalizeAdminWallet(address: string): string {
  return address.toLowerCase();
}

export function checksumAdminWallet(address: string): Address {
  return getAddress(address);
}

export function buildAdminSiweMessage(input: {
  address: string;
  chainId: number;
  domain: string;
  uri: string;
  nonce: string;
  issuedAt?: Date;
}): string {
  if (!ADMIN_NONCE_PATTERN.test(input.nonce)) {
    throw new AdminLoginError("Unable to construct the sign-in message.", "invalid_nonce");
  }
  try {
    return createSiweMessage({
      address: checksumAdminWallet(input.address),
      chainId: input.chainId,
      domain: input.domain,
      nonce: input.nonce,
      uri: input.uri,
      version: "1",
      statement: ADMIN_SIWE_STATEMENT,
      issuedAt: input.issuedAt,
    });
  } catch (err) {
    throw new AdminLoginError("Unable to construct the sign-in message.", "siwe_construct", err);
  }
}

function headerAuthorities(headers: HeaderLike): string[] {
  const out: string[] = [];
  for (const name of ["host", "x-forwarded-host"] as const) {
    const raw = headers.get(name);
    if (!raw) continue;
    for (const part of raw.split(",")) {
      const host = part.trim().toLowerCase();
      if (host) out.push(host);
    }
  }
  return [...new Set(out)];
}

/** Accept only the Host / X-Forwarded-Host of this request. Never localhost vs Preview mix-ups, never arbitrary origins. */
export function siweDomainAllowed(siweDomain: string | undefined, headers: HeaderLike): boolean {
  if (!siweDomain) return false;
  const domain = siweDomain.trim().toLowerCase();
  const authorities = headerAuthorities(headers);
  if (authorities.includes(domain)) return true;
  const domainHost = domain.split(":")[0] ?? "";
  return authorities.some((auth) => (auth.split(":")[0] ?? "") === domainHost && domainHost.length > 0);
}

export function evaluatePortalAdmin(wallet: string, user: PortalAdminRecord | null): PortalAdminDecision {
  const normalized = normalizeAdminWallet(wallet);
  if (!user || normalizeAdminWallet(user.wallet) !== normalized || !user.active) {
    return { ok: false, status: 403, message: "This wallet is not an authorized admin" };
  }
  return { ok: true, wallet: normalized, roles: user.roles };
}

export function adminSessionCookieOptions(expiresAt: Date, secure: boolean) {
  return {
    httpOnly: true as const,
    sameSite: "strict" as const,
    secure,
    expires: expiresAt,
    path: "/",
  };
}

function errorName(err: unknown): string {
  if (err && typeof err === "object" && "name" in err && typeof err.name === "string") return err.name;
  return "";
}

function errorText(err: unknown): string {
  if (!err) return "";
  if (typeof err === "string") return err;
  if (err instanceof AdminLoginError) return err.message;
  if (typeof err === "object") {
    const short = "shortMessage" in err && typeof err.shortMessage === "string" ? err.shortMessage : "";
    const message = "message" in err && typeof err.message === "string" ? err.message : "";
    return short || message;
  }
  return String(err);
}

export function mapAdminLoginError(err: unknown): string {
  if (err instanceof AdminLoginError) return err.message;
  const name = errorName(err);
  const text = errorText(err);
  const combined = `${name} ${text}`;
  if (/user rejected|denied|rejected the request|UserRejectedRequestError/i.test(combined)) {
    return "Signature request was rejected.";
  }
  if (/ConnectorNotConnected|not connected|disconnected/i.test(combined)) {
    return "Connected wallet changed. Please reconnect.";
  }
  if (/ConnectorChainMismatch|chain mismatch|wrong network|ChainMismatch/i.test(combined)) {
    return "Wrong network. Switch your wallet to the configured PairFi chain and try again.";
  }
  if (/Unable to request wallet signature|no_wallet_client/i.test(combined)) {
    return "Unable to request wallet signature.";
  }
  if (err && typeof err === "object" && "status" in err && (err as { status?: number }).status === 403) {
    return text || "Admin authentication failed.";
  }
  if (text.trim()) {
    if (/internal|prisma|econnrefused|secret/i.test(text)) return "Admin authentication failed.";
    return text.split("\n")[0]!.slice(0, 180);
  }
  return "Admin authentication failed.";
}

export async function requestAdminWalletSignature(input: {
  walletClient: AdminWalletSigner | null | undefined;
  address: string | undefined;
  message: string;
}): Promise<Hex> {
  if (!input.address) {
    throw new AdminLoginError("Connect a wallet first.", "disconnected");
  }
  if (!input.walletClient || typeof input.walletClient.signMessage !== "function") {
    throw new AdminLoginError("Unable to request wallet signature.", "no_wallet_client");
  }
  try {
    return await input.walletClient.signMessage({
      account: checksumAdminWallet(input.address),
      message: input.message,
    });
  } catch (err) {
    throw new AdminLoginError(mapAdminLoginError(err), "sign_failed", err);
  }
}

export function assertMatchingSiweAddress(messageAddress: string, connectedAddress: string): void {
  if (normalizeAdminWallet(messageAddress) !== normalizeAdminWallet(connectedAddress)) {
    throw new AdminLoginError("Connected wallet changed. Please reconnect.", "wallet_mismatch");
  }
}

export function logAdminAuthDiagnostic(step: string, extra: Record<string, unknown> = {}): void {
  console.warn("[pairfi-admin-auth]", step, extra);
}
