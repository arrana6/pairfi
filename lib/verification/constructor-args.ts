import { encodeAbiParameters, type Address } from "viem";
import { extractConstructorArgsFromCreation } from "./bytecode";
import { normalizeHex } from "./hex";
import type { PairFiTokenConstructorArgs } from "./types";

export const PAIRFI_TOKEN_CONSTRUCTOR_ABI = [
  { type: "string" },
  { type: "string" },
  { type: "uint256" },
  { type: "address" },
  { type: "address" },
] as const;

export function encodePairFiTokenConstructorArgs(input: {
  name: string;
  symbol: string;
  totalSupply: bigint;
  creator: Address;
  recipient: Address;
}): PairFiTokenConstructorArgs {
  const encoded = encodeAbiParameters(PAIRFI_TOKEN_CONSTRUCTOR_ABI, [
    input.name,
    input.symbol,
    input.totalSupply,
    input.creator,
    input.recipient,
  ]);
  return { ...input, encoded };
}

export function recoverConstructorArgs(input: {
  localCreationBytecode: string;
  onChainCreationBytecode?: string | null;
  name: string;
  symbol: string;
  totalSupply: bigint;
  creator: Address;
  recipient: Address;
}): PairFiTokenConstructorArgs {
  const encoded = encodePairFiTokenConstructorArgs(input);
  if (input.onChainCreationBytecode) {
    const extracted = extractConstructorArgsFromCreation(input.localCreationBytecode, input.onChainCreationBytecode);
    if (extracted && normalizeHex(extracted) !== encoded.encoded) {
      throw new Error(
        `Constructor args from creation bytecode do not match ABI encoding for name/symbol/supply/creator/recipient`,
      );
    }
  }
  return encoded;
}
