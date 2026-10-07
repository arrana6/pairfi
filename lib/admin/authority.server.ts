import { createPublicClient, http, keccak256, toBytes, zeroHash, zeroAddress, type Address, type PublicClient } from "viem";
import { activeChain } from "@/lib/chain/config";
import { requireDeploymentFile } from "@/lib/chain/deployment.server";
import { ProtocolAccessManagerAbi } from "@/lib/abis";
import { ADMIN_CHAIN_ID, ON_CHAIN_ROLES, assertAdminChain, type OnChainRoles } from "./roles";

// Discovery/indexer RPC settings must never select the authorization chain.
function adminRpcUrl(): string {
  return process.env.NATIVE_RPC_URL || process.env.NEXT_PUBLIC_RPC_URL || activeChain.rpcUrls.default.http[0];
}

let adminClient: PublicClient | undefined;

function liveAdminClient(): PublicClient {
  if (!adminClient) {
    adminClient = createPublicClient({
      chain: activeChain,
      transport: http(adminRpcUrl(), {
        timeout: 1_800, retryCount: 0, batch: { wait: 5 },
      }),
    });
  }
  return adminClient;
}

// Next collects route modules at build time. Creating this transport during import
// throws UrlRequiredError when the Preview RPC URL is empty. The first call still
// uses the same URL selection, and methods assigned onto this object win over the live client.
export const publicClient: PublicClient = new Proxy({} as PublicClient, {
  get(target, property, receiver) {
    if (Reflect.has(target, property)) return Reflect.get(target, property, receiver);
    const client = liveAdminClient();
    const value = Reflect.get(client, property, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
  set(target, property, value, receiver) {
    return Reflect.set(target, property, value, receiver);
  },
});

export async function onChainRoles(wallet: Address): Promise<OnChainRoles> {
  assertAdminChain(activeChain.id);
  const [chainId, blockNumber] = await Promise.all([
    publicClient.getChainId(), publicClient.getBlockNumber({ cacheTime: 0 }),
  ]);
  assertAdminChain(chainId);
  // Use the committed native deployment; stale public address overrides cannot grant authority.
  const { accessManager } = requireDeploymentFile(ADMIN_CHAIN_ID);
  if (!accessManager || accessManager === zeroAddress) throw new Error("Admin access manager is not configured.");
  // A failed read fails the whole decision. Never fall back to database roles or cached privileges.
  const held = await Promise.all(ON_CHAIN_ROLES.map((role) => publicClient.readContract({
    address: accessManager,
    abi: ProtocolAccessManagerAbi,
    functionName: "hasRole",
    args: [role === "DEFAULT_ADMIN_ROLE" ? zeroHash : keccak256(toBytes(role)), wallet],
    blockNumber,
  })));
  return Object.fromEntries(ON_CHAIN_ROLES.map((role, i) => [role, held[i] === true])) as OnChainRoles;
}

/** Enumerate the existing role holders, including backup admins with no native profile yet. */
export async function onChainAdminMembers(): Promise<{ wallet: Address; roles: OnChainRoles }[]> {
  assertAdminChain(activeChain.id);
  const [chainId, blockNumber] = await Promise.all([
    publicClient.getChainId(), publicClient.getBlockNumber({ cacheTime: 0 }),
  ]);
  assertAdminChain(chainId);
  const { accessManager } = requireDeploymentFile(ADMIN_CHAIN_ID);
  if (!accessManager || accessManager === zeroAddress) throw new Error("Admin access manager is not configured.");
  const members = new Map<string, { wallet: Address; roles: OnChainRoles }>();
  for (const role of ON_CHAIN_ROLES) {
    const id = role === "DEFAULT_ADMIN_ROLE" ? zeroHash : keccak256(toBytes(role));
    const count = await publicClient.readContract({ address: accessManager, abi: ProtocolAccessManagerAbi, functionName: "getRoleMemberCount", args: [id], blockNumber });
    if (count > 100n) throw new Error("Admin role listing exceeds the supported bound.");
    for (let i = 0n; i < count; i++) {
      const wallet = await publicClient.readContract({ address: accessManager, abi: ProtocolAccessManagerAbi, functionName: "getRoleMember", args: [id, i], blockNumber });
      const key = wallet.toLowerCase();
      if (!members.has(key)) members.set(key, { wallet, roles: Object.fromEntries(ON_CHAIN_ROLES.map((r) => [r, false])) as OnChainRoles });
      members.get(key)!.roles[role] = true;
    }
  }
  return [...members.values()];
}
