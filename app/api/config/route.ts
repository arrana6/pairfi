import { prisma } from "@/lib/db";
import { withNativeApi } from "@/lib/native-api";
import { nativeDatabaseUrl } from "@/lib/native-database";
import { activeChain, isLocalChain, isTestnet } from "@/lib/chain/config";
import { loadDeployment, loadTestAssets, missingDeploymentMessage, resolveIndexerStartBlock } from "@/lib/chain/deployment.server";
import { dataFlags } from "@/lib/data/service";
import { error, json } from "@/lib/api/serialize";
import { stampHostedConfigResponse } from "@/lib/preview/hosted-trading-lock";

/** Discovery-only processes have no 46630 database. Do not fill Native fields from Discovery. */
/** Local only — Next typed routes forbid non-handler exports from route modules. */
const NATIVE_UNCONFIGURED_MESSAGE =
  "DEXOMO native 46630 data is not configured. Chain 4663 Discovery is unchanged and is not used in its place.";

export const dynamic = "force-dynamic";

const ZERO = /^0x0{40}$/i;

function hasAddress(value: string | undefined): boolean {
  return Boolean(value && !ZERO.test(value));
}

function nativeDatabaseConfigured(): boolean {
  try {
    nativeDatabaseUrl();
    return true;
  } catch (err) {
    if (err instanceof Error && err.message === "DEXOMO native database is not configured.") return false;
    throw err;
  }
}

function indexerStartBlock(): string | null {
  try {
    return resolveIndexerStartBlock(activeChain.id).toString();
  } catch {
    return null;
  }
}

/** Runtime configuration for the client: chain, contract addresses, protocol state, test assets. */
async function localGET() {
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
  const chain = {
    id: activeChain.id,
    name: activeChain.name,
    testnet: isTestnet,
    local: isLocalChain,
    explorer: activeChain.blockExplorers?.default.url ?? null,
  };
  const shared = {
    chain,
    addresses,
    testAssets: isTestnet ? loadTestAssets(activeChain.id) : [],
    protocolConfigured,
    deploymentError,
    ...flags,
  };
  if (!nativeDatabaseConfigured()) {
    return json({
      ...shared,
      protocol: null,
      indexer: {
        lastBlock: null,
        updatedAt: null,
        startBlock: indexerStartBlock(),
        factory: addresses.factory ?? null,
        chainId: activeChain.id,
      },
      nativeAvailable: false,
      nativeUnavailableReason: NATIVE_UNCONFIGURED_MESSAGE,
    });
  }
  const startBlock = resolveIndexerStartBlock(activeChain.id).toString();
  try {
    const [state, indexer] = await Promise.all([
      prisma.protocolState.findUnique({ where: { id: 1 } }),
      prisma.indexerState.findUnique({ where: { id: 1 } }),
    ]);
    return json({
      ...shared,
      protocol: state,
      indexer: {
        lastBlock: indexer?.lastBlock ?? null,
        updatedAt: indexer?.updatedAt ?? null,
        startBlock,
        factory: addresses.factory ?? null,
        chainId: indexer?.chainId ?? activeChain.id,
      },
      nativeAvailable: true,
    });
  } catch {
    // A configured Native database that cannot be read stays an error. Discovery rows are not a substitute.
    return error(
      "DEXOMO native data could not be read. Discovery data was not substituted.",
      503,
      undefined,
      "NATIVE_DATABASE_UNAVAILABLE",
    );
  }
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
