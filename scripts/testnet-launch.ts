/**
 * One-shot PairFiFactory.launch on the configured chain (intended for Robinhood Testnet 46630).
 * Uses PRIVATE_KEY and contracts/deployments/<chainId>.json. Prints explorer-verifiable results.
 */
import "dotenv/config";
import { createPublicClient, createWalletClient, decodeEventLog, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { PairFiFactoryAbi } from "@/lib/abis";
import { activeChain } from "@/lib/chain/config";
import { loadDeployment, loadTestAssets, requireDeploymentFile } from "@/lib/chain/deployment.server";

const EXPLORER = (process.env.NEXT_PUBLIC_EXPLORER_URL ?? "https://explorer.testnet.chain.robinhood.com").replace(/\/$/, "");

async function main() {
  const chainId = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 0);
  if (chainId !== 46630) {
    throw new Error(`Refusing to run testnet launch on chain ${chainId}. Set NEXT_PUBLIC_CHAIN_ID=46630.`);
  }
  const artifact = requireDeploymentFile(chainId);
  const addresses = loadDeployment(chainId);
  if (!addresses.factory) throw new Error("factory address missing from 46630 deployment artifact");

  const pk = process.env.PRIVATE_KEY;
  if (!pk) throw new Error("PRIVATE_KEY is required (do not commit it)");
  const account = privateKeyToAccount((pk.startsWith("0x") ? pk : `0x${pk}`) as Hex);

  const testAssets = loadTestAssets(chainId);
  const quote =
    (process.env.QUOTE_ASSET as Address | undefined) ??
    testAssets.find((a) => a.symbol === "WETH")?.token ??
    testAssets.find((a) => a.symbol === "USDG")?.token ??
    testAssets[0]?.token;
  if (!quote) throw new Error("No ACTIVE registry quote asset. Set QUOTE_ASSET to an official registered token, or deploy 46630 with DEPLOY_TEST_ASSETS=true so official WETH/USDG are registered.");

  const name = process.env.LAUNCH_NAME ?? "DEXOMO Test Launch";
  const symbol = process.env.LAUNCH_SYMBOL ?? "PFTL";

  const transport = http(process.env.INDEXER_RPC_URL ?? process.env.NEXT_PUBLIC_RPC_URL ?? "https://rpc.testnet.chain.robinhood.com");
  const publicClient = createPublicClient({ chain: activeChain, transport });
  const walletClient = createWalletClient({ account, chain: activeChain, transport });

  const onChainId = await publicClient.getChainId();
  if (onChainId !== 46630) throw new Error(`RPC reported chain ${onChainId}, expected 46630`);

  const code = await publicClient.getCode({ address: addresses.factory });
  if (!code || code === "0x") throw new Error(`No contract code at factory ${addresses.factory} on 46630`);

  console.log(`Launching ${symbol} on ${activeChain.name} via ${addresses.factory}`);
  console.log(`Quote ${quote}  creator ${account.address}  startBlock ${artifact.startBlock ?? "?"}`);

  const hash = await walletClient.writeContract({
    address: addresses.factory,
    abi: PairFiFactoryAbi,
    functionName: "launch",
    args: [{ name, symbol, quoteAsset: quote, metadataURI: "" }],
    account,
    chain: activeChain,
  });
  console.log(`tx ${hash}`);
  console.log(`explorer ${EXPLORER}/tx/${hash}`);

  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("Launch transaction reverted");

  let pairId = "";
  let token: Address | "" = "";
  let curve: Address | "" = "";
  let quoteAsset: Address | "" = "";
  let creator: Address | "" = "";
  for (const log of receipt.logs) {
    try {
      const decoded = decodeEventLog({ abi: PairFiFactoryAbi, data: log.data, topics: log.topics });
      if (decoded.eventName === "PairCreated") {
        const args = decoded.args as {
          pairId: Hex;
          baseToken: Address;
          quoteAsset: Address;
          bondingCurve: Address;
          creator: Address;
        };
        pairId = args.pairId.toLowerCase();
        token = args.baseToken;
        curve = args.bondingCurve;
        quoteAsset = args.quoteAsset;
        creator = args.creator;
      }
    } catch {
      /* other logs */
    }
  }

  if (!pairId || !token || !curve) throw new Error("PairCreated event not found in receipt");

  console.log(
    JSON.stringify(
      {
        network: "Robinhood Chain Testnet",
        chainId: 46630,
        status: "confirmed",
        name,
        symbol,
        pairId,
        token,
        bondingCurve: curve,
        quoteAsset,
        creator,
        txHash: hash,
        blockNumber: receipt.blockNumber.toString(),
        factory: addresses.factory,
        explorer: {
          tx: `${EXPLORER}/tx/${hash}`,
          token: `${EXPLORER}/token/${token}`,
          curve: `${EXPLORER}/address/${curve}`,
        },
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
