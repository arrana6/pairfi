export class SwapCursorError extends Error {
  readonly code: "cursor_expired" | "cursor_invalid";
  constructor(code: "cursor_expired" | "cursor_invalid") {
    super(
      code === "cursor_expired"
        ? "Swap cursor expired. Refetch from the first page."
        : "Swap cursor is invalid. Refetch from the first page.",
    );
    this.name = "SwapCursorError";
    this.code = code;
  }
}

export type SwapCursorKey = { chainId: number; txHash: string; logIndex: number };

export type SwapCursorRead =
  | { status: "first" }
  | { status: "resolve"; key: SwapCursorKey }
  | { status: "invalid"; reason: "invalid" | "cross-chain" };

const LEGACY = /^(0x[0-9a-fA-F]{64}):(\d+)$/;
const SCOPED_ID = /^(\d+):(0x[0-9a-fA-F]{64}):(\d+)$/;

/** Opaque cursor. The database id is not the public pagination key. */
export function encodeSwapCursor(chainId: number, txHash: string, logIndex: number): string {
  const payload = JSON.stringify({ v: 2, c: chainId, t: txHash.toLowerCase(), l: logIndex });
  return Buffer.from(payload, "utf8").toString("base64url");
}

function decodeOpaque(cursor: string): SwapCursorKey | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as {
      v?: unknown;
      c?: unknown;
      t?: unknown;
      l?: unknown;
    };
    if (parsed.v !== 2 || typeof parsed.c !== "number" || !Number.isInteger(parsed.c)) return null;
    if (typeof parsed.t !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(parsed.t)) return null;
    if (typeof parsed.l !== "number" || !Number.isInteger(parsed.l) || parsed.l < 0) return null;
    return { chainId: parsed.c, txHash: parsed.t.toLowerCase(), logIndex: parsed.l };
  } catch {
    return null;
  }
}

/**
 * Current cursors carry a chain. Legacy txHash:logIndex cursors bind to the requested chain
 * and must be resolved inside that chain's market. A chain mismatch is not looked up elsewhere.
 */
export function readSwapCursor(cursor: string | null | undefined, requestedChainId: number): SwapCursorRead {
  if (!cursor) return { status: "first" };
  const opaque = decodeOpaque(cursor);
  if (opaque) {
    if (opaque.chainId !== requestedChainId) return { status: "invalid", reason: "cross-chain" };
    return { status: "resolve", key: opaque };
  }
  if (cursor.startsWith("{") || cursor.includes(".")) return { status: "invalid", reason: "invalid" };
  const scoped = SCOPED_ID.exec(cursor);
  if (scoped) {
    const chainId = Number(scoped[1]);
    if (chainId !== requestedChainId) return { status: "invalid", reason: "cross-chain" };
    return { status: "resolve", key: { chainId, txHash: scoped[2]!.toLowerCase(), logIndex: Number(scoped[3]) } };
  }
  const legacy = LEGACY.exec(cursor);
  if (legacy) {
    return {
      status: "resolve",
      key: { chainId: requestedChainId, txHash: legacy[1]!.toLowerCase(), logIndex: Number(legacy[2]) },
    };
  }
  return { status: "invalid", reason: "invalid" };
}

/** Lookup stays on the requested market, which already includes the chain. */
export function swapCursorFilter(chainId: number, venueId: string, poolId: string, key: SwapCursorKey) {
  return {
    marketId: `${chainId}:${venueId}:${poolId.toLowerCase()}`,
    txHash: key.txHash,
    logIndex: key.logIndex,
  };
}

export function cursorRowDecision(matches: number): "use" | "expired" | "ambiguous" {
  if (matches > 1) return "ambiguous";
  if (matches === 0) return "expired";
  return "use";
}

export function cursorFailure(decision: "expired" | "ambiguous" | "invalid" | "cross-chain"): SwapCursorError {
  if (decision === "expired") return new SwapCursorError("cursor_expired");
  return new SwapCursorError("cursor_invalid");
}
