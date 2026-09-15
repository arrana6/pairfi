import { prisma } from "@/lib/db";
import { activeChain } from "@/lib/chain/config";
import { loadDeployment } from "@/lib/chain/deployment.server";

/**
 * True when IndexerState is empty or follows the live 46630 factory.
 * False when leftover rows belong to another chain or the archived factory, so APIs
 * must not mix historical PFTL markets into the public-ready Testnet Beta.
 * This does not delete data.
 */
export async function indexerFollowsLiveFactory(): Promise<boolean> {
  const { factory } = loadDeployment(activeChain.id);
  if (!factory) return false;
  const state = await prisma.indexerState.findUnique({ where: { id: 1 } }).catch(() => null);
  if (!state) {
    const leftoverPairs = await prisma.pair.count().catch(() => 1);
    return leftoverPairs === 0;
  }
  if (state.chainId !== activeChain.id) return false;
  if (!state.factory) return false;
  return state.factory.toLowerCase() === factory.toLowerCase();
}
