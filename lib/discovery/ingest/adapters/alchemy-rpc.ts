/**
 * Alchemy RPC polling adapter. Normalizes fixture or injected RPC payloads.
 * Does not open a socket and does not write canonical tables.
 */
import { normalizeJsonRpcWindow, type JsonRpcBlockFixture, type JsonRpcLogFixture } from "./json-rpc";
import type { NormalizedBlockRecord } from "../types";

export type AlchemyRpcBlockFixture = JsonRpcBlockFixture;
export type AlchemyRpcLogFixture = JsonRpcLogFixture;

export function normalizeAlchemyRpcWindow(input: {
  chainId?: number;
  blocks: AlchemyRpcBlockFixture[];
  logs: AlchemyRpcLogFixture[];
  receiptsPresent: boolean;
  deliveryId: string;
  observedAt: string;
}): NormalizedBlockRecord[] {
  return normalizeJsonRpcWindow({ ...input, source: "alchemy-rpc" });
}
