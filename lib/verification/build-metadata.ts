import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PAIRFI_TOKEN_NAME, PAIRFI_TOKEN_SOURCE } from "./constants";
import { normalizeHex } from "./hex";
import type { BuildSettings } from "./types";

export type FoundryArtifact = {
  bytecode: { object: string; linkReferences?: Record<string, unknown> };
  deployedBytecode: {
    object: string;
    linkReferences?: Record<string, unknown>;
    immutableReferences?: Record<string, Array<{ start: number; length: number }>>;
  };
  metadata: {
    compiler: { version: string };
    language?: string;
    sources?: Record<string, unknown>;
    settings: {
      optimizer?: { enabled?: boolean; runs?: number };
      evmVersion?: string;
      viaIR?: boolean;
      metadata?: { bytecodeHash?: string };
      remappings?: string[];
      compilationTarget?: Record<string, string>;
      libraries?: Record<string, unknown>;
    };
  };
};

export type StandardJsonInput = {
  language: "Solidity";
  sources: Record<string, { content: string }>;
  settings: {
    optimizer: { enabled: boolean; runs: number };
    evmVersion: string;
    viaIR: boolean;
    metadata: { bytecodeHash: string; appendCBOR: boolean; useLiteralContent: boolean };
    remappings: string[];
    libraries: Record<string, unknown>;
    outputSelection: Record<string, Record<string, string[]>>;
  };
};

export function pairFiTokenArtifactPath(contractsRoot: string): string {
  return join(contractsRoot, "out", "PairFiToken.sol", "PairFiToken.json");
}

export function loadFoundryArtifact(path: string): FoundryArtifact {
  return JSON.parse(readFileSync(path, "utf8")) as FoundryArtifact;
}

export function extractBuildSettings(artifact: FoundryArtifact): BuildSettings {
  const settings = artifact.metadata.settings;
  const compiler = artifact.metadata.compiler.version.replace(/^v/, "");
  const target = settings.compilationTarget ?? { [PAIRFI_TOKEN_SOURCE]: PAIRFI_TOKEN_NAME };
  const sourcePath = Object.keys(target)[0] ?? PAIRFI_TOKEN_SOURCE;
  const contractName = target[sourcePath] ?? PAIRFI_TOKEN_NAME;
  const libraries: Record<string, string> = {};
  const rawLibs = settings.libraries ?? {};
  for (const [file, mapping] of Object.entries(rawLibs)) {
    if (mapping && typeof mapping === "object") {
      for (const [name, address] of Object.entries(mapping as Record<string, string>)) {
        libraries[`${file}:${name}`] = address;
      }
    }
  }

  return {
    solidityCompiler: compiler,
    blockscoutCompilerVersion: compiler.startsWith("v") ? compiler : `v${compiler}`,
    optimizer: Boolean(settings.optimizer?.enabled),
    optimizerRuns: Number(settings.optimizer?.runs ?? 0),
    viaIR: Boolean(settings.viaIR),
    evmVersion: settings.evmVersion ?? "cancun",
    bytecodeHash: settings.metadata?.bytecodeHash ?? "ipfs",
    sourcePath,
    contractName,
    libraries,
    creationBytecode: normalizeHex(artifact.bytecode.object),
    runtimeBytecode: normalizeHex(artifact.deployedBytecode.object),
    immutableReferences: artifact.deployedBytecode.immutableReferences ?? {},
    remappings: settings.remappings ?? [],
    sources: Object.keys(artifact.metadata.sources ?? {}),
  };
}

export function parseFoundryToml(toml: string): {
  solcVersion: string;
  optimizer: boolean;
  optimizerRuns: number;
  viaIR: boolean;
  evmVersion: string;
} {
  const pick = (key: string): string | undefined => {
    const match = toml.match(new RegExp(`^${key}\\s*=\\s*(.+)$`, "m"));
    return match?.[1]?.trim();
  };
  const unquote = (value: string | undefined, fallback: string): string => {
    if (!value) return fallback;
    return value.replace(/^"|"$/g, "");
  };
  return {
    solcVersion: unquote(pick("solc_version"), "0.8.26"),
    optimizer: unquote(pick("optimizer"), "true") === "true",
    optimizerRuns: Number(unquote(pick("optimizer_runs"), "200")),
    viaIR: unquote(pick("via_ir"), "false") === "true",
    evmVersion: unquote(pick("evm_version"), "cancun"),
  };
}

export function buildStandardJsonInput(contractsRoot: string, artifact: FoundryArtifact): StandardJsonInput {
  const settings = extractBuildSettings(artifact);
  const sources: Record<string, { content: string }> = {};
  for (const rel of settings.sources) {
    sources[rel] = { content: readFileSync(join(contractsRoot, rel), "utf8") };
  }
  return {
    language: "Solidity",
    sources,
    settings: {
      optimizer: { enabled: settings.optimizer, runs: settings.optimizerRuns },
      evmVersion: settings.evmVersion,
      viaIR: settings.viaIR,
      metadata: {
        bytecodeHash: settings.bytecodeHash,
        appendCBOR: true,
        useLiteralContent: false,
      },
      remappings: settings.remappings,
      libraries: artifact.metadata.settings.libraries ?? {},
      // Robinhood Testnet Blockscout's rust verifier matches bytecode when outputSelection
      // is the broad solc star form used by other verified 0.8.26 contracts on this explorer.
      outputSelection: {
        "*": {
          "": ["*"],
          "*": ["*"],
        },
      },
    },
  };
}

export function contractNameForVerifier(settings: BuildSettings): string {
  return `${settings.sourcePath}:${settings.contractName}`;
}

/** Blockscout v2 standard-input expects the Solidity contract name, not `path:name`. */
export function contractNameForBlockscoutV2(settings: BuildSettings): string {
  return settings.contractName;
}

export function assertNoLinkedLibraries(artifact: FoundryArtifact): void {
  const createLinks = artifact.bytecode.linkReferences ?? {};
  const runtimeLinks = artifact.deployedBytecode.linkReferences ?? {};
  if (Object.keys(createLinks).length > 0 || Object.keys(runtimeLinks).length > 0) {
    throw new Error("PairFiToken unexpectedly has linked libraries");
  }
}
