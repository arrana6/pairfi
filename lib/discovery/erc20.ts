import { getAddress, type Address, type Hex, type PublicClient } from "viem";
import { NATIVE_ETH_ADDRESS } from "./constants";
import { ERC20_BYTES32_ABI, ERC20_STRING_ABI } from "./events";
import { isNativeAsset } from "./identity";
import { resolveTokenMetadata } from "./metadata";
import type { ResolvedTokenMetadata } from "./types";

export async function readErc20Metadata(client: PublicClient, address: Address): Promise<ResolvedTokenMetadata> {
  if (isNativeAsset(address) || address.toLowerCase() === NATIVE_ETH_ADDRESS.toLowerCase()) {
    return resolveTokenMetadata({ name: "Ether", symbol: "ETH", decimals: 18 });
  }
  const checksum = getAddress(address);
  const [name, symbol, decimals, totalSupply] = await Promise.all([
    readString(client, checksum, "name"),
    readString(client, checksum, "symbol"),
    client
      .readContract({ address: checksum, abi: ERC20_STRING_ABI, functionName: "decimals" })
      .then((v) => Number(v))
      .catch(() => null),
    client
      .readContract({ address: checksum, abi: ERC20_STRING_ABI, functionName: "totalSupply" })
      .then((v) => v)
      .catch(() => null),
  ]);
  return resolveTokenMetadata({ name, symbol, decimals, totalSupply });
}

async function readString(client: PublicClient, address: Address, fn: "name" | "symbol"): Promise<unknown> {
  try {
    return await client.readContract({ address, abi: ERC20_STRING_ABI, functionName: fn });
  } catch {
    try {
      return await client.readContract({ address, abi: ERC20_BYTES32_ABI, functionName: fn });
    } catch {
      return null;
    }
  }
}

export async function getBlockTimestamp(client: PublicClient, blockNumber: bigint): Promise<Date> {
  const block = await client.getBlock({ blockNumber });
  return new Date(Number(block.timestamp) * 1000);
}

export async function getTxFrom(client: PublicClient, hash: Hex): Promise<Address | null> {
  try {
    const tx = await client.getTransaction({ hash });
    return tx.from;
  } catch {
    return null;
  }
}
