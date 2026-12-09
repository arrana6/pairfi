import { prisma } from "@/lib/db";
import { activeChain, isLocalChain, isTestnet } from "@/lib/chain/config";
import { loadDeployment, loadTestAssets } from "@/lib/chain/deployment.server";
import { dataFlags } from "@/lib/data/service";
import { publicTradingFlags } from "@/lib/dexomo/flags";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Runtime configuration for the client: chain, contract addresses, protocol state, test assets. */
export async function GET() {
  const [state, indexer] = await Promise.all([
    prisma.protocolState.findUnique({ where: { id: 1 } }).catch(() => null),
    prisma.indexerState.findUnique({ where: { id: 1 } }).catch(() => null),
  ]);
  const flags = dataFlags();
  return json({
    chain: { id: activeChain.id, name: activeChain.name, testnet: isTestnet, local: isLocalChain, explorer: activeChain.blockExplorers?.default.url ?? null },
    addresses: loadDeployment(activeChain.id),
    testAssets: isTestnet ? loadTestAssets(activeChain.id) : [],
    protocol: state,
    indexer: indexer ? { lastBlock: indexer.lastBlock, updatedAt: indexer.updatedAt } : null,
    ...flags,
    trading: publicTradingFlags(),
  });
}
