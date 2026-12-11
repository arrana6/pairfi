export type TradeWriteSurface = "pair-page" | "protocol";

/**
 * The pair page is a Phase 2 read surface. Protocol mounts keep the existing
 * swap, approval, graduation, and faucet path. This does not change chain config
 * or the shared write executor.
 */
export function pairSurfaceMayWrite(surface: TradeWriteSurface): boolean {
  return surface === "protocol";
}
