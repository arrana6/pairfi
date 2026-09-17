import type { Hex } from "viem";
import { SOLC_METADATA_CBOR_MARKER } from "./constants";
import { hexByteLength, normalizeHex, strip0x, writeHexBytes } from "./hex";
import type { BytecodeMatch } from "./types";

export type ImmutableRef = { start: number; length: number };

export function stripSolcMetadata(bytecode: string): Hex {
  const hex = normalizeHex(bytecode);
  const body = strip0x(hex);
  const idx = body.lastIndexOf(SOLC_METADATA_CBOR_MARKER);
  if (idx === -1) return hex;
  return `0x${body.slice(0, idx)}` as Hex;
}

export function applyOnChainImmutables(
  templateRuntime: string,
  onChainRuntime: string,
  immutableReferences: Record<string, ImmutableRef[]>,
): Hex {
  const local = normalizeHex(templateRuntime);
  const remote = normalizeHex(onChainRuntime);
  if (hexByteLength(local) !== hexByteLength(remote)) {
    throw new Error(
      `Runtime length mismatch: local ${hexByteLength(local)} bytes vs on-chain ${hexByteLength(remote)} bytes`,
    );
  }
  let filled = local;
  for (const refs of Object.values(immutableReferences)) {
    for (const ref of refs) {
      const onChainSlice = strip0x(remote).slice(ref.start * 2, (ref.start + ref.length) * 2);
      filled = writeHexBytes(filled, ref.start, `0x${onChainSlice}`);
    }
  }
  return filled;
}

export function matchPairFiTokenBytecode(input: {
  localRuntime: string;
  onChainRuntime: string;
  localCreation: string;
  onChainCreation?: string | null;
  constructorArgs?: string | null;
  immutableReferences: Record<string, ImmutableRef[]>;
}): BytecodeMatch {
  const filled = applyOnChainImmutables(input.localRuntime, input.onChainRuntime, input.immutableReferences);
  const runtimeMatch = filled === normalizeHex(input.onChainRuntime);
  const metadataMatch = stripSolcMetadata(filled) === stripSolcMetadata(input.onChainRuntime);

  let creationMatch: boolean | null = null;
  if (input.onChainCreation) {
    const localCreation = normalizeHex(input.localCreation);
    const remoteCreation = normalizeHex(input.onChainCreation);
    if (input.constructorArgs) {
      const expected = `0x${strip0x(localCreation)}${strip0x(input.constructorArgs)}`;
      creationMatch = normalizeHex(expected) === remoteCreation;
    } else {
      creationMatch = remoteCreation.startsWith(localCreation);
    }
  }

  return { runtimeMatch, creationMatch, metadataMatch };
}

export function extractConstructorArgsFromCreation(localCreation: string, onChainCreation: string): Hex | null {
  const local = strip0x(localCreation);
  const remote = strip0x(onChainCreation);
  if (!remote.startsWith(local)) return null;
  const args = remote.slice(local.length);
  if (!args) return `0x` as Hex;
  return `0x${args}` as Hex;
}
