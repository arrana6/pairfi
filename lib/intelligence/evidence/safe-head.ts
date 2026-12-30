export interface SafeHeadSample {
  headBlock: number;
  safeHeadBlock: number;
  blockHash: string;
  blockTimestampMs: number;
  observedAtMs: number;
}

type FetchLike = typeof fetch;

function hexQuantity(value: unknown): number | null {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]+$/.test(value)) return null;
  const parsed = Number(BigInt(value));
  return Number.isSafeInteger(parsed) ? parsed : null;
}

async function rpc(url: string, method: string, params: unknown[], fetchImpl: FetchLike): Promise<unknown> {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(4_000),
  });
  if (!response.ok) throw new Error(`RPC HTTP ${response.status}`);
  const body = (await response.json()) as { result?: unknown; error?: { message?: string } };
  if (body.error) throw new Error(body.error.message || "RPC error");
  return body.result;
}

/** Read-only safe-head sample. The observation time is when this process received the block, not process uptime. */
export async function sampleSafeHead(input: {
  rpcUrl: string;
  confirmations: number;
  nowMs: number;
  fetchImpl?: FetchLike;
}): Promise<SafeHeadSample> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const headBlock = hexQuantity(await rpc(input.rpcUrl, "eth_blockNumber", [], fetchImpl));
  if (headBlock === null || input.confirmations < 0 || headBlock < input.confirmations) throw new Error("Safe chain head unavailable");
  const safeHeadBlock = headBlock - input.confirmations;
  const block = (await rpc(input.rpcUrl, "eth_getBlockByNumber", [`0x${safeHeadBlock.toString(16)}`, false], fetchImpl)) as {
    number?: unknown;
    hash?: unknown;
    timestamp?: unknown;
  } | null;
  const number = hexQuantity(block?.number);
  const timestamp = hexQuantity(block?.timestamp);
  if (!block || number !== safeHeadBlock || typeof block.hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(block.hash) || timestamp === null) {
    throw new Error("Safe chain head sample is not current");
  }
  return { headBlock, safeHeadBlock, blockHash: block.hash, blockTimestampMs: timestamp * 1000, observedAtMs: input.nowMs };
}

export async function fetchBlockHashes(rpcUrl: string, blockNumbers: number[], fetchImpl: FetchLike = fetch): Promise<Record<string, string>> {
  const unique = [...new Set(blockNumbers)].slice(0, 64);
  const hashes: Record<string, string> = {};
  for (const blockNumber of unique) {
    const block = (await rpc(rpcUrl, "eth_getBlockByNumber", [`0x${blockNumber.toString(16)}`, false], fetchImpl)) as { hash?: unknown } | null;
    if (!block || typeof block.hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(block.hash)) {
      throw new Error(`Missing canonical block hash for block ${blockNumber}`);
    }
    hashes[String(blockNumber)] = block.hash;
  }
  return hashes;
}
