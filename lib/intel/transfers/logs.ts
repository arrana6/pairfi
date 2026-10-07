import { decodeEventLog, parseAbiItem, type Log } from "viem";
import { TRANSFER_INDEX_CHAIN_ID } from "@/lib/intel/constants";
import type { TokenTransferFact } from "@/lib/intel/types";

export const ERC20_TRANSFER_EVENT = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);

export function assertTransferIndexChain(chainId: number): void {
  if (chainId !== TRANSFER_INDEX_CHAIN_ID) {
    throw new Error(`Token transfer indexing is read-only and limited to Robinhood Chain ${TRANSFER_INDEX_CHAIN_ID}. Refusing chain ${chainId}.`);
  }
}

export function planTransferRanges(fromBlock: bigint, toBlock: bigint, batchSize: bigint): Array<{ from: bigint; to: bigint }> {
  if (toBlock < fromBlock) return [];
  const size = batchSize > 0n ? batchSize : 2_000n;
  const ranges: Array<{ from: bigint; to: bigint }> = [];
  let cursor = fromBlock;
  while (cursor <= toBlock) {
    const end = cursor + size - 1n > toBlock ? toBlock : cursor + size - 1n;
    ranges.push({ from: cursor, to: end });
    cursor = end + 1n;
  }
  return ranges;
}

type TransferLog = {
  data: `0x${string}`;
  topics: readonly `0x${string}`[] | [];
  transactionHash?: `0x${string}` | null;
  logIndex?: number | null;
  blockNumber?: bigint | null;
};

export function transferFactFromLog(input: {
  chainId: number;
  tokenAddress: string;
  log: TransferLog;
  timestamp: string;
}): TokenTransferFact | null {
  if (input.log.transactionHash == null || input.log.logIndex == null || input.log.blockNumber == null) return null;
  try {
    const decoded = decodeEventLog({
      abi: [ERC20_TRANSFER_EVENT],
      data: input.log.data,
      topics: input.log.topics as Log["topics"],
    });
    const args = decoded.args as { from?: string; to?: string; value?: bigint };
    if (!args.from || !args.to || args.value == null || args.value <= 0n) return null;
    return {
      chainId: input.chainId,
      tokenAddress: input.tokenAddress.toLowerCase(),
      from: args.from.toLowerCase(),
      to: args.to.toLowerCase(),
      amount: args.value.toString(),
      txHash: input.log.transactionHash.toLowerCase(),
      logIndex: input.log.logIndex,
      blockNumber: input.log.blockNumber.toString(),
      timestamp: input.timestamp,
    };
  } catch {
    return null;
  }
}
