/**
 * Read-only simulation of the unsigned 46630 engineering swap.
 * Uses eth_call / estimateGas only. Does not sign, approve, or submit.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, http } from "viem";
import { TESTNET_V3_VENUE } from "../lib/trading/chains";
import { TESTNET_RPC_URL } from "../lib/verification/constants";
import { LIVE_TRADING_ENABLED } from "../lib/trading/safety/live-gate";
import { AUTOPILOT_ENABLED } from "../lib/trading/safety/autopilot";
import {
  MAINNET_EXECUTION_ENABLED,
  TESTNET_EXECUTION_ENABLED,
  TESTNET_RPC_APPROVED,
  WALLET_SIGNING_APPROVED,
} from "../lib/trading/execution/gates";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";

const OFFICIAL_TESTNET_RPC = "https://rpc.testnet.chain.robinhood.com";
const MAX_CALLS = 12;
let calls = 0;

function bump(label: string) {
  calls += 1;
  if (calls > MAX_CALLS) throw new Error(`RPC budget exceeded at ${label}`);
}

if (TESTNET_RPC_URL !== OFFICIAL_TESTNET_RPC) throw new Error("Only the official Robinhood testnet RPC is allowed.");
if (
  LIVE_TRADING_ENABLED !== false ||
  AUTOPILOT_ENABLED !== false ||
  TESTNET_EXECUTION_ENABLED !== false ||
  MAINNET_EXECUTION_ENABLED !== false ||
  TESTNET_RPC_APPROVED !== false ||
  WALLET_SIGNING_APPROVED !== false ||
  LIVE_PRODUCTION_ACTIVATION_APPROVED !== false
) {
  throw new Error("Refusing swap simulation while a live gate is open.");
}

const plan = JSON.parse(readFileSync("docs/unsigned-46630-v3-swap-plan.json", "utf8")) as {
  encodingWalletFixture: `0x${string}`;
  approvals: { to: `0x${string}`; data: `0x${string}` }[];
  swap: { to: `0x${string}`; data: `0x${string}` };
  dedicatedWalletConfigured: boolean;
};

const client = createPublicClient({
  transport: http(OFFICIAL_TESTNET_RPC, { timeout: 20_000, retryCount: 1 }),
});

async function main() {
  bump("chainId");
  const chainId = await client.getChainId();
  if (chainId !== 46630) throw new Error(`expected chain 46630, got ${chainId}`);

  const from = plan.encodingWalletFixture;
  const approval = plan.approvals[0];
  if (!approval) throw new Error("unsigned plan is missing the exact-amount approval");

  bump("call.approval");
  let approvalResult: string;
  try {
    const result = await client.call({ account: from, to: approval.to, data: approval.data });
    approvalResult = result.data ?? "0x";
  } catch (error) {
    approvalResult = error instanceof Error ? error.message.slice(0, 240) : String(error);
  }

  bump("call.swap");
  let swapResult: string;
  try {
    const result = await client.call({ account: from, to: plan.swap.to, data: plan.swap.data });
    swapResult = result.data ?? "0x";
  } catch (error) {
    swapResult = error instanceof Error ? error.message.slice(0, 240) : String(error);
  }

  bump("estimate.approval");
  let approvalGas: string;
  try {
    approvalGas = (await client.estimateGas({ account: from, to: approval.to, data: approval.data })).toString();
  } catch (error) {
    approvalGas = error instanceof Error ? error.message.slice(0, 240) : String(error);
  }

  bump("estimate.swap");
  let swapGas: string;
  try {
    swapGas = (await client.estimateGas({ account: from, to: plan.swap.to, data: plan.swap.data })).toString();
  } catch (error) {
    swapGas = error instanceof Error ? error.message.slice(0, 240) : String(error);
  }

  const report = {
    rpc: OFFICIAL_TESTNET_RPC,
    chainId,
    fromFixture: from,
    dedicatedWalletConfigured: plan.dedicatedWalletConfigured,
    router: TESTNET_V3_VENUE.router,
    approvalCall: approvalResult,
    swapCall: swapResult,
    approvalGas,
    swapGas,
    signed: false,
    submitted: false,
    approvalsBroadcast: false,
    rpcCalls: calls,
    note: "Fixture account is unfunded. A revert here does not authorize signing. A dedicated funded wallet is still required.",
  };
  writeFileSync("docs/testnet-46630-unsigned-swap-simulation.json", `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
