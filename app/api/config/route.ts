import { prisma } from "@/lib/db";
import { withNativeApi } from "@/lib/native-api";
import { activeChain, isLocalChain, isTestnet } from "@/lib/chain/config";
import { loadDeployment, loadTestAssets, missingDeploymentMessage, resolveIndexerStartBlock } from "@/lib/chain/deployment.server";
import { dataFlags } from "@/lib/data/service";
import { json } from "@/lib/api/serialize";
import { stampHostedConfigResponse } from "@/lib/preview/hosted-trading-lock";

export const dynamic = "force-dynamic";

const ZERO = /^0x0{40}$/i;

function hasAddress(value: string | undefined): boolean {
  return Boolean(value && !ZERO.test(value));
}

/** Runtime configuration for the client: chain, contract addresses, protocol state, test assets. */
async function localGET() {
  const [state, indexer] = await Promise.all([
    prisma.protocolState.findUnique({ where: { id: 1 } }).catch(() => null),
    prisma.indexerState.findUnique({ where: { id: 1 } }).catch(() => null),
  ]);
  const flags = dataFlags();
  let addresses: Record<string, string> = {};
  let deploymentError: string | null = null;
  try {
    addresses = loadDeployment(activeChain.id);
  } catch (err) {
    deploymentError = err instanceof Error ? err.message : missingDeploymentMessage(activeChain.id);
  }
  const protocolConfigured = hasAddress(addresses.factory) && hasAddress(addresses.assetRegistry) && hasAddress(addresses.pairRegistry);
  if (!protocolConfigured && !deploymentError) {
    deploymentError = missingDeploymentMessage(activeChain.id);
  }
  return json({
    chain: { id: activeChain.id, name: activeChain.name, testnet: isTestnet, local: isLocalChain, explorer: activeChain.blockExplorers?.default.url ?? null },
    addresses,
    testAssets: isTestnet ? loadTestAssets(activeChain.id) : [],
    protocol: state,
    indexer: {
      lastBlock: indexer?.lastBlock ?? null,
      updatedAt: indexer?.updatedAt ?? null,
      startBlock: resolveIndexerStartBlock(activeChain.id).toString(),
      factory: addresses.factory ?? null,
      chainId: indexer?.chainId ?? activeChain.id,
    },
    protocolConfigured,
    deploymentError,
    ...flags,
  });
}

const proxiedGET = withNativeApi(localGET);

/**
 * Native bodies are forwarded, then the hosted trading lock overwrites previewLockTrading.
 * VERCEL=1 never unlocks Launch/Buy/Sell/graduation/secondary-pair via this route.
 * This module does not read DISCOVERY_DATABASE_URL or AGENTS_DATABASE_URL.
 */
export async function GET(req: Request) {
  return stampHostedConfigResponse(await proxiedGET(req));
}
