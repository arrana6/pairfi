import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { ROBINHOOD_TESTNET_CHAIN_ID } from "../../domain/robinhood.ts";

const RPC = "https://rpc.testnet.chain.robinhood.com";

export type DelegationVerdict =
  | { ok: true; chainId: number; registry: string }
  | { ok: false; code: "DELEGATION_NOT_ONCHAIN" | "DELEGATION_MISMATCH" | "MAINNET_DISABLED"; message: string };

/**
 * Reads a scoped-delegation registry. The env flag alone is not enough:
 * live submission stays closed until this call verifies the owner and agent on chain 46630.
 * No signer is used here.
 */
export async function verifyScopedDelegation(input: {
  registry: string | null;
  owner: string;
  agentId: string;
}): Promise<DelegationVerdict> {
  if (!input.registry) {
    return {
      ok: false,
      code: "DELEGATION_NOT_ONCHAIN",
      message: "PAIRFI_TS_DELEGATION_REGISTRY is unset, so scoped wallet delegation is not verified on Robinhood testnet.",
    };
  }
  const registry = input.registry.toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(registry)) {
    return { ok: false, code: "DELEGATION_NOT_ONCHAIN", message: "Delegation registry address is invalid." };
  }
  const chainId = await ethChainId();
  if (chainId !== ROBINHOOD_TESTNET_CHAIN_ID) {
    return { ok: false, code: "MAINNET_DISABLED", message: `RPC chain id ${chainId} is not Robinhood testnet ${ROBINHOOD_TESTNET_CHAIN_ID}.` };
  }
  const code = await ethGetCode(registry);
  if (code === "0x" || code === "0x0") {
    return { ok: false, code: "DELEGATION_NOT_ONCHAIN", message: "Delegation registry has no bytecode on Robinhood testnet." };
  }
  const active = await ethCall(registry, delegationSelector(input.owner, input.agentId));
  if (!active || active === "0x" || BigInt(active) === 0n) {
    return {
      ok: false,
      code: "DELEGATION_MISMATCH",
      message: "The registry did not report an active delegation for this owner and agent.",
    };
  }
  return { ok: true, chainId, registry };
}

async function ethChainId(): Promise<number> {
  const result = await rpc("eth_chainId", []);
  return Number(result);
}

async function ethGetCode(address: string): Promise<string> {
  return String(await rpc("eth_getCode", [address, "latest"]));
}

async function ethCall(to: string, data: string): Promise<string> {
  try {
    return String(await rpc("eth_call", [{ to, data }, "latest"]));
  } catch {
    return "0x";
  }
}

async function rpc(method: string, params: unknown[]): Promise<unknown> {
  const response = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await response.json()) as { result?: unknown; error?: { message?: string } };
  if (body.error) throw new Error(body.error.message ?? "rpc error");
  return body.result;
}

/**
 * Calls `isDelegated(address owner, bytes32 agentId) view returns (bool)`.
 * agentId is keccak256 of the agent id string. A missing function or false result refuses the order.
 */
function delegationSelector(owner: string, agentId: string): string {
  const selector = bytesToHex(keccak_256(new TextEncoder().encode("isDelegated(address,bytes32)"))).slice(0, 8);
  const ownerWord = owner.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const idWord = bytesToHex(keccak_256(new TextEncoder().encode(agentId)));
  return `0x${selector}${ownerWord}${idWord}`;
}
