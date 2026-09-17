import { getAddress, type Address, type Hex } from "viem";
import type { StandardJsonInput } from "./build-metadata";
import { TESTNET_BLOCKSCOUT_API, TESTNET_BLOCKSCOUT_V2 } from "./constants";
import { isEmptyHex, normalizeHex } from "./hex";
import type { ExplorerVerificationState, VerificationFailureCode } from "./types";
import { VerificationError } from "./types";

export type BlockscoutClientOptions = {
  apiBase?: string;
  v2Base?: string;
  fetchImpl?: typeof fetch;
  apiKey?: string;
};

export type VerifySourceSubmission = {
  address: Address;
  compilerVersion: string;
  contractName: string;
  standardJson: StandardJsonInput;
  constructorArgs: Hex;
  licenseType?: string;
};

export type VerifySourceResult = {
  alreadyVerified: boolean;
  guid: string | null;
  raw: unknown;
};

function apiUrl(base: string, query: Record<string, string>): string {
  const url = new URL(base);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return url.toString();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asBool(value: unknown): boolean {
  return value === true || value === "true" || value === 1 || value === "1";
}

function asAddress(value: unknown): Address | null {
  const raw = asString(value);
  if (!raw || !raw.startsWith("0x") || raw.length !== 42) return null;
  try {
    return getAddress(raw);
  } catch {
    return null;
  }
}

function asHex(value: unknown): Hex | null {
  const raw = asString(value);
  if (!raw) return null;
  try {
    return normalizeHex(raw);
  } catch {
    return null;
  }
}

export function classifyBlockscoutText(text: string): {
  outcome: "ALREADY_VERIFIED" | "VERIFIED" | "PENDING" | "FAILED";
  code?: VerificationFailureCode;
  retryable?: boolean;
} {
  const msg = text.toLowerCase();
  if (msg.includes("already verif")) return { outcome: "ALREADY_VERIFIED" };
  if (msg.includes("pass - verified") || msg === "verified" || msg.includes("successfully verified")) {
    return { outcome: "VERIFIED" };
  }
  if (msg.includes("verification started") || msg.includes("pending")) return { outcome: "PENDING" };
  if (msg.includes("rate limit") || msg.includes("too many requests")) {
    return { outcome: "FAILED", code: "RATE_LIMITED", retryable: true };
  }
  if (msg.includes("unauthorized") || msg.includes("invalid api") || msg.includes("apikey")) {
    return { outcome: "FAILED", code: "INVALID_API_CONFIG", retryable: false };
  }
  if (msg.includes("compiler")) return { outcome: "FAILED", code: "COMPILER_MISMATCH", retryable: false };
  if (msg.includes("constructor")) return { outcome: "FAILED", code: "CONSTRUCTOR_ARGS_MISMATCH", retryable: false };
  if (msg.includes("bytecode")) return { outcome: "FAILED", code: "BYTECODE_MISMATCH", retryable: false };
  if (msg.includes("implementation") && msg.includes("not")) {
    return { outcome: "FAILED", code: "IMPLEMENTATION_NOT_VERIFIED", retryable: false };
  }
  if (msg.includes("fail") || msg.includes("unable to verify") || msg.includes("error")) {
    return { outcome: "FAILED", code: "UNKNOWN_FAILURE", retryable: false };
  }
  return { outcome: "FAILED", code: "UNKNOWN_FAILURE", retryable: false };
}

export function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export class BlockscoutClient {
  private readonly apiBase: string;
  private readonly v2Base: string;
  private readonly fetchImpl: typeof fetch;
  private readonly apiKey: string | undefined;

  constructor(opts: BlockscoutClientOptions = {}) {
    this.apiBase = (opts.apiBase ?? TESTNET_BLOCKSCOUT_API).replace(/\/$/, "");
    this.v2Base = (opts.v2Base ?? TESTNET_BLOCKSCOUT_V2).replace(/\/$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.apiKey = opts.apiKey;
  }

  async readContractState(address: Address): Promise<ExplorerVerificationState> {
    const addrUrl = `${this.v2Base}/addresses/${address}`;
    const scUrl = `${this.v2Base}/smart-contracts/${address}`;
    const [addrRes, scRes] = await Promise.all([this.getJson(addrUrl), this.getJson(scUrl, { allowNotFound: true })]);
    const addr = asRecord(addrRes.body);
    const sc = asRecord(scRes.body);
    if (!addr && !sc) {
      throw new VerificationError("BLOCKSCOUT_UNAVAILABLE", "Blockscout did not recognize the contract address", true);
    }

    const implementations = Array.isArray(sc?.implementations)
      ? sc.implementations
      : Array.isArray(addr?.implementations)
        ? addr.implementations
        : [];
    const implHash = implementations
      .map((item) => asAddress(asRecord(item)?.address ?? asRecord(item)?.hash ?? item))
      .find((item): item is Address => Boolean(item));

    const proxyType = asString(sc?.proxy_type ?? addr?.proxy_type);
    const sourceVerified = asBool(sc?.is_verified) || asBool(addr?.is_verified);

    return {
      contractRecognized: Boolean(addr || sc),
      sourceVerified,
      fullyVerified: asBool(sc?.is_fully_verified),
      partiallyVerified: asBool(sc?.is_partially_verified),
      proxyDetected: Boolean(proxyType && proxyType !== "unknown"),
      implementationDetected: Boolean(implHash),
      implementation: implHash ?? null,
      name: asString(sc?.name ?? addr?.name),
      creationTx: asHex(addr?.creation_transaction_hash),
      creatorAddress: asAddress(addr?.creator_address_hash),
      creationBytecode: asHex(sc?.creation_bytecode),
      deployedBytecode: asHex(sc?.deployed_bytecode),
      proxyType,
      creationType: await this.readCreationType(address),
    };
  }

  private async readCreationType(address: Address): Promise<string | null> {
    const url = `${this.v2Base}/addresses/${address}/internal-transactions`;
    try {
      const { body } = await this.getJson(url, { allowNotFound: true });
      const record = asRecord(body);
      const items = Array.isArray(record?.items) ? record.items : [];
      const created = items.find((item) => {
        const row = asRecord(item);
        const createdContract = asRecord(row?.created_contract);
        return asAddress(createdContract?.hash)?.toLowerCase() === address.toLowerCase();
      });
      return asString(asRecord(created)?.type);
    } catch {
      return null;
    }
  }

  async submitStandardJson(input: VerifySourceSubmission): Promise<VerifySourceResult> {
    const form = new FormData();
    form.set("module", "contract");
    form.set("action", "verifysourcecode");
    form.set("codeformat", "solidity-standard-json-input");
    form.set("contractaddress", input.address);
    form.set("contractname", input.contractName);
    form.set("compilerversion", input.compilerVersion);
    form.set("sourceCode", JSON.stringify(input.standardJson));
    form.set("constructorArguments", input.constructorArgs.replace(/^0x/i, ""));
    form.set("autodetectConstructorArguments", "false");
    form.set("optimizationUsed", input.standardJson.settings.optimizer.enabled ? "1" : "0");
    form.set("runs", String(input.standardJson.settings.optimizer.runs));
    form.set("evmversion", input.standardJson.settings.evmVersion);
    form.set("licenseType", input.licenseType ?? "1");
    if (this.apiKey) form.set("apikey", this.apiKey);

    const res = await this.fetchImpl(this.apiBase, { method: "POST", body: form });
    const text = await res.text();
    if (res.status === 429) {
      throw new VerificationError("RATE_LIMITED", "Blockscout rate limited the verification request", true);
    }
    if (!res.ok) {
      const retryable = isRetryableHttpStatus(res.status);
      throw new VerificationError(
        retryable ? "BLOCKSCOUT_UNAVAILABLE" : "UNKNOWN_FAILURE",
        `Blockscout verification HTTP ${res.status}: ${text.slice(0, 300)}`,
        retryable,
      );
    }

    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      const classified = classifyBlockscoutText(text);
      if (classified.outcome === "ALREADY_VERIFIED") return { alreadyVerified: true, guid: null, raw: text };
      throw new VerificationError("UNKNOWN_FAILURE", `Unparseable Blockscout response: ${text.slice(0, 300)}`);
    }

    const record = asRecord(parsed);
    const result = record?.result;
    const message = asString(record?.message) ?? "";
    const resultText = typeof result === "string" ? result : JSON.stringify(result ?? parsed);
    const classified = classifyBlockscoutText(`${message} ${resultText}`);
    if (classified.outcome === "ALREADY_VERIFIED") {
      return { alreadyVerified: true, guid: null, raw: parsed };
    }
    const guid = typeof result === "string" && /^[0-9a-f]{16,}$/i.test(result) ? result : null;
    if (guid && record?.status !== "0") {
      return { alreadyVerified: false, guid, raw: parsed };
    }
    if (record?.status === "0" || classified.outcome === "FAILED") {
      throw new VerificationError(
        classified.code ?? "UNKNOWN_FAILURE",
        resultText || message || "Blockscout rejected verification",
        classified.retryable ?? false,
      );
    }
    if (typeof result === "string" && result.length > 0) {
      return { alreadyVerified: false, guid: result, raw: parsed };
    }
    return { alreadyVerified: false, guid: null, raw: parsed };
  }

  /**
   * Native Blockscout v2 standard-json verification. This is the method that
   * source-verified PairFiToken on Robinhood Testnet when `files[0]` is the
   * Foundry standard JSON with star `outputSelection` and `license_type=none`.
   */
  async submitStandardInputV2(input: VerifySourceSubmission): Promise<VerifySourceResult> {
    const form = new FormData();
    const contractName = input.contractName.includes(":")
      ? input.contractName.slice(input.contractName.lastIndexOf(":") + 1)
      : input.contractName;
    form.set("compiler_version", input.compilerVersion);
    form.set("contract_name", contractName);
    form.set("license_type", mapLicenseToV2(input.licenseType));
    form.set("autodetect_constructor_args", "false");
    form.set("constructor_args", input.constructorArgs.replace(/^0x/i, ""));
    const payload = JSON.stringify(input.standardJson);
    form.set("files[0]", new Blob([payload], { type: "application/json" }), "standard-input.json");

    const url = `${this.v2Base}/smart-contracts/${input.address}/verification/via/standard-input`;
    const res = await this.fetchImpl(url, { method: "POST", body: form });
    const text = await res.text();
    if (res.status === 429) {
      throw new VerificationError("RATE_LIMITED", "Blockscout rate limited the v2 verification request", true);
    }
    if (!res.ok) {
      const retryable = isRetryableHttpStatus(res.status);
      throw new VerificationError(
        retryable ? "BLOCKSCOUT_UNAVAILABLE" : "UNKNOWN_FAILURE",
        `Blockscout v2 verification HTTP ${res.status}: ${text.slice(0, 300)}`,
        retryable,
      );
    }

    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      const classified = classifyBlockscoutText(text);
      if (classified.outcome === "ALREADY_VERIFIED") return { alreadyVerified: true, guid: null, raw: text };
      if (classified.outcome === "PENDING") return { alreadyVerified: false, guid: null, raw: text };
      throw new VerificationError("UNKNOWN_FAILURE", `Unparseable Blockscout v2 response: ${text.slice(0, 300)}`);
    }

    const record = asRecord(parsed);
    const message = asString(record?.message) ?? asString(record?.result) ?? JSON.stringify(parsed);
    const classified = classifyBlockscoutText(message);
    if (classified.outcome === "ALREADY_VERIFIED") {
      return { alreadyVerified: true, guid: null, raw: parsed };
    }
    if (classified.outcome === "FAILED") {
      throw new VerificationError(classified.code ?? "UNKNOWN_FAILURE", message, classified.retryable ?? false);
    }
    return { alreadyVerified: false, guid: null, raw: parsed };
  }

  async checkStatus(guid: string): Promise<{
    outcome: "ALREADY_VERIFIED" | "VERIFIED" | "PENDING" | "FAILED";
    text: string;
    code?: VerificationFailureCode;
    retryable?: boolean;
  }> {
    const url = apiUrl(this.apiBase, {
      module: "contract",
      action: "checkverifystatus",
      guid,
      ...(this.apiKey ? { apikey: this.apiKey } : {}),
    });
    const { body } = await this.getJson(url);
    const record = asRecord(body);
    const text = asString(record?.result) ?? asString(record?.message) ?? JSON.stringify(body);
    return { ...classifyBlockscoutText(text), text };
  }

  private async getJson(url: string, opts?: { allowNotFound?: boolean }): Promise<{ status: number; body: unknown }> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, { headers: { accept: "application/json" } });
    } catch (error) {
      throw new VerificationError(
        "BLOCKSCOUT_UNAVAILABLE",
        `Blockscout request failed: ${error instanceof Error ? error.message : String(error)}`,
        true,
      );
    }
    if (res.status === 429) {
      throw new VerificationError("RATE_LIMITED", `Blockscout rate limited GET ${url}`, true);
    }
    if (opts?.allowNotFound && (res.status === 404 || res.status === 422)) {
      return { status: res.status, body: null };
    }
    if (!res.ok) {
      const retryable = isRetryableHttpStatus(res.status);
      throw new VerificationError(
        retryable ? "BLOCKSCOUT_UNAVAILABLE" : "UNKNOWN_FAILURE",
        `Blockscout HTTP ${res.status} for ${url}`,
        retryable,
      );
    }
    return { status: res.status, body: (await res.json()) as unknown };
  }
}

export function explorerAddressUrl(origin: string, address: Address): string {
  return `${origin.replace(/\/$/, "")}/address/${address}`;
}

export function explorerTokenUrl(origin: string, address: Address): string {
  return `${origin.replace(/\/$/, "")}/token/${address}`;
}

function mapLicenseToV2(licenseType: string | undefined): string {
  const raw = (licenseType ?? "none").toLowerCase();
  if (raw === "1" || raw === "none") return "none";
  if (raw === "3" || raw === "mit") return "mit";
  return raw;
}

export { isEmptyHex };
