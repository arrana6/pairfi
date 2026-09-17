import type { Address, Hex } from "viem";

export const VERIFICATION_FAILURE_CODES = [
  "COMPILER_MISMATCH",
  "BYTECODE_MISMATCH",
  "CONSTRUCTOR_ARGS_MISMATCH",
  "IMPLEMENTATION_NOT_VERIFIED",
  "UNSUPPORTED_PROXY",
  "BLOCKSCOUT_UNAVAILABLE",
  "RATE_LIMITED",
  "INVALID_API_CONFIG",
  "UNKNOWN_FAILURE",
] as const;

export type VerificationFailureCode = (typeof VERIFICATION_FAILURE_CODES)[number];

export type VerificationOutcome = "VERIFIED" | "ALREADY_VERIFIED" | "FAILED";

export type DeploymentArchitecture =
  | "CREATE"
  | "CREATE2"
  | "EIP-1167"
  | "ERC1967"
  | "BEACON"
  | "OTHER";

export type ArchitectureReport = {
  type: DeploymentArchitecture;
  proxyOrClone: boolean;
  implementation: Address | null;
  identicalRuntimeAcrossTokens: boolean;
};

export type BuildSettings = {
  solidityCompiler: string;
  blockscoutCompilerVersion: string;
  optimizer: boolean;
  optimizerRuns: number;
  viaIR: boolean;
  evmVersion: string;
  bytecodeHash: string;
  sourcePath: string;
  contractName: string;
  libraries: Record<string, string>;
  creationBytecode: Hex;
  runtimeBytecode: Hex;
  immutableReferences: Record<string, Array<{ start: number; length: number }>>;
  remappings: string[];
  sources: string[];
};

export type PairFiTokenConstructorArgs = {
  name: string;
  symbol: string;
  totalSupply: bigint;
  creator: Address;
  recipient: Address;
  encoded: Hex;
};

export type ExplorerVerificationState = {
  contractRecognized: boolean;
  sourceVerified: boolean;
  fullyVerified: boolean;
  partiallyVerified: boolean;
  proxyDetected: boolean;
  implementationDetected: boolean;
  implementation: Address | null;
  name: string | null;
  creationTx: Hex | null;
  creatorAddress: Address | null;
  creationBytecode: Hex | null;
  deployedBytecode: Hex | null;
  proxyType: string | null;
  creationType: string | null;
};

export type BytecodeMatch = {
  runtimeMatch: boolean;
  creationMatch: boolean | null;
  metadataMatch: boolean;
};

export class VerificationError extends Error {
  readonly code: VerificationFailureCode;
  readonly retryable: boolean;

  constructor(code: VerificationFailureCode, message: string, retryable = false) {
    super(message);
    this.name = "VerificationError";
    this.code = code;
    this.retryable = retryable;
  }
}
