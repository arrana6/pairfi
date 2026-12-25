/**
 * Fixture wrappers for newly onboarded JSON-RPC providers.
 * They reuse the shared JSON-RPC contract. No socket is opened.
 */
import { normalizeJsonRpcWindow, type JsonRpcBlockFixture, type JsonRpcLogFixture } from "./json-rpc";
import type { NormalizedBlockRecord } from "../types";

type RpcWindowInput = {
  chainId?: number;
  blocks: JsonRpcBlockFixture[];
  logs: JsonRpcLogFixture[];
  receiptsPresent: boolean;
  deliveryId: string;
  observedAt: string;
};

export function normalizeDrpcRpcWindow(input: RpcWindowInput): NormalizedBlockRecord[] {
  return normalizeJsonRpcWindow({ ...input, source: "drpc-rpc" });
}

export function normalizeValidationCloudRpcWindow(input: RpcWindowInput): NormalizedBlockRecord[] {
  return normalizeJsonRpcWindow({ ...input, source: "validation-cloud-rpc" });
}

export function normalizeChainstackRpcWindow(input: RpcWindowInput): NormalizedBlockRecord[] {
  return normalizeJsonRpcWindow({ ...input, source: "chainstack-rpc" });
}

export function normalizePinaxRpcWindow(input: RpcWindowInput): NormalizedBlockRecord[] {
  return normalizeJsonRpcWindow({ ...input, source: "pinax-rpc" });
}
