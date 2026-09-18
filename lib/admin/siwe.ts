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
  | { ok: false; status: 403; code: "ADMIN_NOT_FOUND" | "ADMIN_INACTIVE"; message: string };

export type AdminAuthFailCode =
  | "INVALID_PAYLOAD"
  | "INVALID_SIWE_MESSAGE"
  | "INVALID_NONCE"
  | "NONCE_MISSING"
  | "DOMAIN_MISMATCH"
  | "URI_MISMATCH"
  | "CHAIN_MISMATCH"
  | "SIGNATURE_INVALID"
  | "SIGNER_MISMATCH"
  | "ADMIN_NOT_FOUND"
  | "ADMIN_INACTIVE"
  | "SESSION_CREATION_FAILED";

export type AdminSessionSecretState = "PRESENT" | "MISSING" | "INVALID CONFIG";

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

export function requestOrigin(headers: HeaderLike): string | null {
  const host = headerAuthorities(headers)[0];
  if (!host) return null;
  const protoRaw = (headers.get("x-forwarded-proto") ?? "").split(",")[0]?.trim().toLowerCase();
  let proto: "http" | "https";
  if (protoRaw === "http" || protoRaw === "https") proto = protoRaw;
  else {
    const hostname = host.split(":")[0] ?? host;
    proto = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" ? "http" : "https";
  }
  return `${proto}://${host}`;
}

/** URI must match this request's origin exactly (trailing slash ignored). No Production/localhost fallback. */
export function siweUriAllowed(siweUri: string | undefined, headers: HeaderLike): boolean {
  if (!siweUri) return false;
  const expected = requestOrigin(headers);
  if (!expected) return false;
  return siweUri.replace(/\/$/, "").toLowerCase() === expected.replace(/\/$/, "").toLowerCase();
}

export function evaluateNonce(
  row: { expiresAt: Date; wallet: string | null } | null,
  now = new Date(),
): { ok: true } | { ok: false; code: "NONCE_MISSING" | "INVALID_NONCE"; message: string } {
  if (!row) return { ok: false, code: "NONCE_MISSING", message: "Authentication request expired" };
  if (row.expiresAt < now || row.wallet) return { ok: false, code: "INVALID_NONCE", message: "Authentication request expired" };
  return { ok: true };
}

export function evaluateSiweChain(
  messageChainId: number | undefined,
  expectedChainId: number,
): { ok: true } | { ok: false; code: "CHAIN_MISMATCH"; message: string } {
  if (messageChainId !== expectedChainId) {
    return { ok: false, code: "CHAIN_MISMATCH", message: "Wrong chain in SIWE message" };
  }
  return { ok: true };
}

export function adminSessionSecretState(env: Record<string, string | undefined> = process.env): AdminSessionSecretState {
  const raw = env.ADMIN_SESSION_SECRET;
  if (raw === undefined || raw === "") return "MISSING";
  if (raw.trim().length < 16) return "INVALID CONFIG";
  return "PRESENT";
}

export function requestMetaFromHeaders(headers: HeaderLike) {
  return {
    ip: headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || undefined,
    userAgent: headers.get("user-agent") || undefined,
  };
}

export function parseAdminVerifyPayload(body: unknown): { ok: true; message: string; signature: Hex } | { ok: false; code: "INVALID_PAYLOAD"; message: string } {
  if (!body || typeof body !== "object") {
    return { ok: false, code: "INVALID_PAYLOAD", message: "message and signature are required" };
  }
  const message = "message" in body && typeof body.message === "string" ? body.message : "";
  const signature = "signature" in body && typeof body.signature === "string" ? body.signature : "";
  if (!message || !signature || !signature.startsWith("0x")) {
    return { ok: false, code: "INVALID_PAYLOAD", message: "message and signature are required" };
  }
  return { ok: true, message, signature: signature as Hex };
}

export function userMessageForAuthCode(code: AdminAuthFailCode | string): string {
  switch (code) {
    case "SIGNATURE_INVALID":
      return "Wallet signature invalid";
    case "SESSION_CREATION_FAILED":
      return "Authentication succeeded but the admin session could not be established.";
    case "ADMIN_NOT_FOUND":
    case "ADMIN_INACTIVE":
      return "Wallet not authorized";
    case "INVALID_NONCE":
    case "NONCE_MISSING":
      return "Authentication request expired";
    case "SIGNER_MISMATCH":
      return "Connected wallet changed. Please reconnect.";
    case "CHAIN_MISMATCH":
      return "Wrong network. Switch your wallet to the configured PairFi chain and try again.";
    default:
      return "Admin authentication failed.";
  }
}

export function evaluatePortalAdmin(wallet: string, user: PortalAdminRecord | null): PortalAdminDecision {
  const normalized = normalizeAdminWallet(wallet);
  if (!user || normalizeAdminWallet(user.wallet) !== normalized) {
    return { ok: false, status: 403, code: "ADMIN_NOT_FOUND", message: "Wallet not authorized" };
  }
  if (!user.active) {
    return { ok: false, status: 403, code: "ADMIN_INACTIVE", message: "Wallet not authorized" };
  }
  return { ok: true, wallet: normalized, roles: user.roles };
}

export function adminSessionCookieOptions(expiresAt: Date, secure: boolean) {
  return {
    httpOnly: true as const,
    sameSite: "lax" as const,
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
  if (err && typeof err === "object" && "code" in err && typeof err.code === "string" && err.code) {
    return userMessageForAuthCode(err.code);
  }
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
    return userMessageForAuthCode("ADMIN_NOT_FOUND");
  }
  if (text.trim()) {
    if (/internal|prisma|econnrefused|secret/i.test(text)) return userMessageForAuthCode("SESSION_CREATION_FAILED");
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
