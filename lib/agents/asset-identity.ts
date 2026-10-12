import { activeChain } from "@/lib/chain/config";
import { normalizeDiscoveryAddress } from "@/lib/discovery/identity";

type AssetIdentity = { chainId: number; address: string | null | undefined };

/** PairFi identity: chain + lowercase EVM address. Native ETH is the zero
 * address; WETH remains its own ERC20. Symbols never establish identity. */
export function isSameAsset(left: AssetIdentity, right: AssetIdentity): boolean {
  if (!Number.isSafeInteger(left.chainId) || left.chainId <= 0 || left.chainId !== right.chainId) return false;
  const address = normalizeDiscoveryAddress(left.address);
  return address !== null && address === normalizeDiscoveryAddress(right.address);
}

/** Pair records contain two assets on one chain. Legacy stored suggestions and
 * manual Builder requests use the active chain; observations supply theirs. */
export function isSelfPair(pair: { baseToken: string; quoteAsset: string | null }, chainId = activeChain.id): boolean {
  return isSameAsset({ chainId, address: pair.baseToken }, { chainId, address: pair.quoteAsset });
}

export function assertDistinctPairAssets(pair: { baseToken: string; quoteAsset: string | null }): void {
  if (isSelfPair(pair)) throw new Error("Pair proposals require two different assets.");
}
