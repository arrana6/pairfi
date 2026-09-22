import { prisma } from "@/lib/db";
import { activeChain } from "@/lib/chain/config";
import { loadDeployment } from "@/lib/chain/deployment.server";

/**
 * True when IndexerState follows the live 46630 factory, or when there is no
 * IndexerState and no leftover Pair rows. False when leftover Preview-seed or
 * archived-factory rows would otherwise leak into Testnet Beta APIs.
 * This does not delete data.
 */
export async function indexerFollowsLiveFactory(options: { throwOnError?: boolean } = {}): Promise<boolean> {
  const { factory } = loadDeployment(activeChain.id);
  if (!factory) return false;
  const state = await prisma.indexerState.findUnique({ where: { id: 1 } }).catch((error) => {
    if (options.throwOnError) throw error;
    return null;
  });
  if (!state) {
    const leftoverPairs = await prisma.pair.count().catch((error) => {
      if (options.throwOnError) throw error;
      return 1;
    });
    return leftoverPairs === 0;
  }
  if (state.chainId !== activeChain.id) return false;
  if (!state.factory) return false;
  return state.factory.toLowerCase() === factory.toLowerCase();
}
