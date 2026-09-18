/**
 * Verify a PairFi-created token on Robinhood Chain Testnet Blockscout.
 *
 * Read-only wrt chain state: no wallet, no private key, no broadcast.
 * Explorer verification is an HTTP API call, not a transaction.
 *
 * Submits Foundry standard JSON to Blockscout v2 (HTTP only).
 *
 * Usage:
 *   pnpm verify:testnet-token -- --address 0x...
 *   pnpm verify:testnet-token -- --address 0x... --dry-run
 */
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { getAddress, isAddress, type Address } from "viem";
import { VerificationError, pairFiTokenArtifactPath, verifyTestnetPairFiToken } from "@/lib/verification";

function flag(name: string): boolean {
  return process.argv.includes(name);
}

function arg(name: string): string | undefined {
  const prefixed = `${name}=`;
  const inline = process.argv.find((value) => value.startsWith(prefixed));
  if (inline) return inline.slice(prefixed.length);
  const idx = process.argv.indexOf(name);
  if (idx >= 0) return process.argv[idx + 1];
  return undefined;
}

function ensureArtifact(root: string): void {
  const artifact = pairFiTokenArtifactPath(join(root, "contracts"));
  if (existsSync(artifact)) return;
  const forge = spawnSync("forge", ["build", "--skip", "test", "--skip", "script"], {
    cwd: join(root, "contracts"),
    stdio: "inherit",
    env: process.env,
  });
  if (forge.status !== 0) {
    throw new Error("forge build failed; cannot load authoritative PairFiToken bytecode");
  }
}

async function main(): Promise<void> {
  const root = process.cwd();
  const raw = arg("--address") ?? process.env.TOKEN_ADDRESS;
  if (!raw || !isAddress(raw)) {
    throw new Error("Pass a token address: pnpm verify:testnet-token -- --address 0x...");
  }
  const address = getAddress(raw) as Address;
  const dryRun = flag("--dry-run") || flag("--skip-submit");
  ensureArtifact(root);

  const report = await verifyTestnetPairFiToken({
    address,
    root,
    rpcUrl: process.env.NEXT_PUBLIC_RPC_URL ?? process.env.INDEXER_RPC_URL,
    explorerOrigin: process.env.NEXT_PUBLIC_EXPLORER_URL,
    submit: !dryRun,
    apiKey: process.env.BLOCKSCOUT_API_KEY?.trim() || undefined,
  });

  console.log(`chain: ${report.chainId}`);
  console.log(`address: ${report.address}`);
  console.log(`architecture: ${report.architecture.type}`);
  console.log(`proxy/clone: ${report.architecture.proxyOrClone ? "YES" : "NO"}`);
  console.log(`isPairFiToken: ${report.isPairFiToken ? "YES" : "NO"}`);
  console.log(`tokenFactory: ${report.tokenFactory}`);
  console.log(`creator: ${report.creator}`);
  console.log(`name: ${report.name}`);
  console.log(`symbol: ${report.symbol}`);
  console.log(`decimals: ${report.decimals}`);
  console.log(`totalSupply: ${report.totalSupply.toString()}`);
  console.log(`compiler: ${report.compiler}`);
  console.log(`runtime bytecode match: ${report.runtimeMatch ? "PASS" : "FAIL"}`);
  console.log(
    `creation bytecode/constructor match: ${
      report.creationMatch == null ? "NOT APPLICABLE" : report.creationMatch ? "PASS" : "FAIL"
    }`,
  );
  console.log(`explorer: ${report.explorerUrl}`);
  if (dryRun) {
    console.log("submit: skipped (--dry-run)");
    console.log(report.sourceVerified ? "ALREADY_VERIFIED" : "NOT_SUBMITTED");
    return;
  }
  console.log(`submitted: ${report.submitted ? "YES" : "NO"}`);
  console.log(report.outcome);
}

main().catch((error) => {
  if (error instanceof VerificationError) {
    console.error(`${error.code}: ${error.message}`);
    console.error("FAILED");
    process.exit(1);
  }
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("4663") || message.includes("chain")) {
    console.error(message);
    console.error("FAILED");
    process.exit(1);
  }
  console.error(message);
  console.error("FAILED");
  process.exit(1);
});
