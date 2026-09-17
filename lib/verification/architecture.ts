import { getAddress, type Address, type Hex } from "viem";
import { EIP1167_PREFIX, EIP1167_SUFFIX } from "./constants";
import { addressFromWord, isEmptyHex, strip0x } from "./hex";
import type { ArchitectureReport, DeploymentArchitecture } from "./types";

export function detectEip1167Clone(runtimeBytecode: string): Address | null {
  const body = strip0x(runtimeBytecode);
  if (body.length < (10 + 20 + 15) * 2) return null;
  if (!body.startsWith(EIP1167_PREFIX)) return null;
  if (!body.endsWith(EIP1167_SUFFIX)) return null;
  if (body.length !== (10 + 20 + 15) * 2) return null;
  return getAddress(`0x${body.slice(EIP1167_PREFIX.length, EIP1167_PREFIX.length + 40)}`);
}

export function architectureFromEvidence(input: {
  runtimeBytecode: string;
  creationInternalType?: string | null;
  implementationSlot?: string | null;
  beaconSlot?: string | null;
}): ArchitectureReport {
  const clone = detectEip1167Clone(input.runtimeBytecode);
  if (clone) {
    return {
      type: "EIP-1167",
      proxyOrClone: true,
      implementation: clone,
      identicalRuntimeAcrossTokens: false,
    };
  }

  const impl = slotAddress(input.implementationSlot);
  if (impl) {
    return {
      type: "ERC1967",
      proxyOrClone: true,
      implementation: impl,
      identicalRuntimeAcrossTokens: true,
    };
  }

  const beacon = slotAddress(input.beaconSlot);
  if (beacon) {
    return {
      type: "BEACON",
      proxyOrClone: true,
      implementation: beacon,
      identicalRuntimeAcrossTokens: true,
    };
  }

  const createdVia = (input.creationInternalType ?? "").toLowerCase();
  let type: DeploymentArchitecture = "CREATE";
  if (createdVia === "create2") type = "CREATE2";
  else if (createdVia === "create") type = "CREATE";
  else if (createdVia && createdVia !== "create") type = "OTHER";

  return {
    type,
    proxyOrClone: false,
    implementation: null,
    // PairFiToken stores `creator` as an immutable, so runtime bytecode differs per token.
    identicalRuntimeAcrossTokens: false,
  };
}

function slotAddress(word: string | null | undefined): Address | null {
  if (isEmptyHex(word)) return null;
  try {
    const addr = addressFromWord(word as Hex);
    if (addr === "0x0000000000000000000000000000000000000000") return null;
    return addr;
  } catch {
    return null;
  }
}
