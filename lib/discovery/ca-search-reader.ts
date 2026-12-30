/**
 * Read-only JSON-RPC transport for Robinhood Chain contract identification.
 * It exposes eth_chainId, eth_blockNumber, eth_getCode, and a 4-byte eth_call.
 * It has no signer, no send method, and no retry loop.
 * Construction does not open a socket. A call does one HTTP request.
 */
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import {
  CA_LOOKUP_MAX_CODE_BYTES,
  CA_LOOKUP_TIMEOUT_MS,
  type ChainCall,
  type ReadOnlyChainProvider,
} from "@/lib/discovery/ca-chain-lookup";

const ALLOWED_METHODS = new Set(["eth_chainId", "eth_blockNumber", "eth_getCode", "eth_call"]);
const MAX_BODY_BYTES = (CA_LOOKUP_MAX_CODE_BYTES + 256) * 2;

export type ContractReaderFetch = (url: string, init: RequestInit) => Promise<Response>;

export function createReadOnlyContractReader(input: {
  url: string;
  fetch?: ContractReaderFetch;
  timeoutMs?: number;
  maxBodyBytes?: number;
}): ReadOnlyChainProvider {
  const url = readOnlyRpcUrl(input.url);
  const fetchImpl = input.fetch ?? ((target, init) => fetch(target, init));
  const timeoutMs = input.timeoutMs ?? CA_LOOKUP_TIMEOUT_MS;
  const maxBodyBytes = input.maxBodyBytes ?? MAX_BODY_BYTES;
  let observedChainId: number | null = null;

  async function rpc(method: string, params: unknown[]): Promise<unknown> {
    if (!ALLOWED_METHODS.has(method)) throw new Error("method refused");
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "error",
      });
      if (!response.ok) throw new Error("rpc http status");
      const parsed = JSON.parse(await readLimitedBody(response, maxBodyBytes)) as {
        result?: unknown;
        error?: { message?: string };
      };
      if (parsed.error) throw new Error(parsed.error.message || "rpc error");
      return parsed.result;
    } catch (err) {
      throw asRpcError(err);
    }
  }

  function requireRobinhoodChain() {
    if (observedChainId !== ROBINHOOD_CHAIN_ID) throw new Error("chain id refused");
  }

  return {
    async chainId() {
      const id = hexQuantity(await rpc("eth_chainId", []));
      observedChainId = id;
      return id;
    },
    async blockNumber() {
      requireRobinhoodChain();
      return hexQuantity(await rpc("eth_blockNumber", []));
    },
    async getCode(address, blockNumber) {
      requireRobinhoodChain();
      const code = await rpc("eth_getCode", [address20(address), hexBlock(blockNumber)]);
      if (typeof code !== "string" || !/^0x[0-9a-fA-F]*$/.test(code)) throw new Error("malformed code");
      return code;
    },
    async call(tx: ChainCall, blockNumber) {
      requireRobinhoodChain();
      const data = await rpc("eth_call", [{ to: address20(tx.to), data: selectorData(tx.data) }, hexBlock(blockNumber)]);
      if (typeof data !== "string" || !/^0x[0-9a-fA-F]*$/.test(data)) throw new Error("malformed call");
      return data;
    },
  };
}

export function readOnlyRpcUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("rpc url refused");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("rpc url refused");
  if (parsed.username || parsed.password) throw new Error("rpc url refused");
  return parsed.toString();
}

function address20(value: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) throw new Error("address refused");
  return value.toLowerCase();
}

function selectorData(value: string): string {
  if (!/^0x[0-9a-fA-F]{8}$/.test(value)) throw new Error("call data refused");
  return value.toLowerCase();
}

function hexBlock(blockNumber: number): string {
  if (!Number.isSafeInteger(blockNumber) || blockNumber < 0) throw new Error("block refused");
  return `0x${blockNumber.toString(16)}`;
}

function hexQuantity(value: unknown): number {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{1,16}$/.test(value)) throw new Error("bad quantity");
  const parsed = Number.parseInt(value, 16);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error("bad quantity");
  return parsed;
}

async function readLimitedBody(response: Response, maxBodyBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    if (text.length > maxBodyBytes) throw new Error("rpc response too large");
    return text;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    total += next.value.byteLength;
    if (total > maxBodyBytes) {
      await reader.cancel();
      throw new Error("rpc response too large");
    }
    chunks.push(next.value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

function asRpcError(err: unknown): Error {
  if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError" || err.message === "rpc timeout")) {
    return new Error("rpc timeout");
  }
  return err instanceof Error ? err : new Error("rpc failed");
}

export const CONTRACT_READER_CHAIN_ID = ROBINHOOD_CHAIN_ID;
