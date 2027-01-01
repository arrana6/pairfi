/**
 * Honest capability and status for the eight DEXOMO read-only agents and scanners.
 * Reports configuration presence only. Never returns secrets, URLs, or tokens.
 * Does not start a worker, sign, or invent scan results.
 */
import { agentsApiConfigured } from "@/lib/agents/live/api-client";
import { nativeApiBase } from "@/lib/agents/live/native-catalog";
import { hostedPublicWebRuntime } from "@/lib/server/hosted-environment";

export const SCANNER_IDS = [
  "pair-scout",
  "dyor",
  "rwa-scout",
  "whale-watcher",
  "pair-hunter",
  "new-launch-hunter",
  "momentum-scout",
  "pool-watcher",
] as const;

export type ScannerId = (typeof SCANNER_IDS)[number];

export type ScannerAvailability =
  | "ready"
  | "auth-required"
  | "worker-required"
  | "config-required"
  | "unavailable";

export type ScannerCapability = {
  id: ScannerId;
  name: string;
  engine: string;
  publicRead: boolean;
  needsAuth: boolean;
  needsWorker: boolean;
  readOnly: true;
  canExecute: false;
};

export type ScannerRuntimeConfig = {
  nativeCatalogConfigured: boolean;
  agentsApiConfigured: boolean;
  agentsDatabaseConfigured: boolean;
  discoveryConfigured: boolean;
  hostedPreview: boolean;
};

export type ScannerStatusReport = ScannerCapability & {
  availability: ScannerAvailability;
  label: string;
  detail: string;
};

export const SCANNER_CAPABILITIES: readonly ScannerCapability[] = [
  {
    id: "pair-scout",
    name: "Pair Scout",
    engine: "pair-scout",
    publicRead: true,
    needsAuth: false,
    needsWorker: false,
    readOnly: true,
    canExecute: false,
  },
  {
    id: "dyor",
    name: "DYOR",
    engine: "dyor",
    publicRead: true,
    needsAuth: false,
    needsWorker: false,
    readOnly: true,
    canExecute: false,
  },
  {
    id: "rwa-scout",
    name: "RWA Scout",
    engine: "rwa-scout",
    publicRead: false,
    needsAuth: true,
    needsWorker: true,
    readOnly: true,
    canExecute: false,
  },
  {
    id: "whale-watcher",
    name: "Whale Watcher",
    engine: "whale-watcher",
    publicRead: false,
    needsAuth: true,
    needsWorker: true,
    readOnly: true,
    canExecute: false,
  },
  {
    id: "pair-hunter",
    name: "Pair Hunter",
    engine: "pair-hunter",
    publicRead: false,
    needsAuth: true,
    needsWorker: true,
    readOnly: true,
    canExecute: false,
  },
  {
    id: "new-launch-hunter",
    name: "New Launch Hunter",
    engine: "new-launch-hunter",
    publicRead: false,
    needsAuth: true,
    needsWorker: true,
    readOnly: true,
    canExecute: false,
  },
  {
    id: "momentum-scout",
    name: "Momentum Scout",
    engine: "momentum-scout",
    publicRead: false,
    needsAuth: true,
    needsWorker: true,
    readOnly: true,
    canExecute: false,
  },
  {
    id: "pool-watcher",
    name: "Pool Watcher",
    engine: "momentum-scout",
    publicRead: false,
    needsAuth: true,
    needsWorker: true,
    readOnly: true,
    canExecute: false,
  },
];

const BY_ID = new Map(SCANNER_CAPABILITIES.map((row) => [row.id, row]));

export function getScannerCapability(id: ScannerId): ScannerCapability {
  const row = BY_ID.get(id);
  if (!row) throw new Error("Unknown scanner.");
  return row;
}

/** Map a create-page template or product alias onto a scanner status id. Custom has no scanner card. */
export function scannerIdFromCreateTemplate(raw: string | undefined): ScannerId | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === "new-launch-filter") return "new-launch-hunter";
  if ((SCANNER_IDS as readonly string[]).includes(trimmed)) return trimmed as ScannerId;
  return null;
}

export function scannerStatusForCreateTemplate(
  raw: string | undefined,
  input: { config: ScannerRuntimeConfig; signedIn: boolean },
): ScannerStatusReport | null {
  const id = scannerIdFromCreateTemplate(raw);
  return id ? reportScannerStatus(id, input) : null;
}

export type AgentsPersistenceMode = "remote-api" | "local-database" | "local-memory" | "unavailable";

/** Where saved agents actually live. Missing durable storage stays honest. */
export function agentsPersistenceMode(env: Record<string, string | undefined> = process.env): AgentsPersistenceMode {
  const config = readScannerRuntimeConfig(env);
  if (config.agentsApiConfigured) return "remote-api";
  if (config.hostedPreview) return "unavailable";
  if (config.agentsDatabaseConfigured) return "local-database";
  return "local-memory";
}

export function agentsPersistenceNotice(mode: AgentsPersistenceMode = agentsPersistenceMode()): string | null {
  if (mode === "local-memory") {
    return "This host has no agents database or agents API. Saved agents stay in process memory and are lost when the process restarts. Scans still need the agents worker.";
  }
  if (mode === "unavailable") {
    return "Hosted agents storage is not configured. Agents cannot be saved here.";
  }
  return null;
}

/** Boolean configuration only. Missing values stay false. Secret values are not copied. */
export function readScannerRuntimeConfig(env: Record<string, string | undefined> = process.env): ScannerRuntimeConfig {
  return {
    nativeCatalogConfigured: nativeApiBase(env) != null,
    agentsApiConfigured: agentsApiConfigured(env),
    agentsDatabaseConfigured: Boolean(env.AGENTS_DATABASE_URL?.trim()),
    discoveryConfigured: discoveryReadConfigured(env),
    hostedPreview: env.VERCEL === "1",
  };
}

function discoveryReadConfigured(env: Record<string, string | undefined>): boolean {
  const token = env.PAIRFI_DISCOVERY_API_TOKEN ?? "";
  const remoteUrl = env.PAIRFI_DISCOVERY_API_URL?.trim();
  const remote = Boolean(remoteUrl) && token.length > 0;
  if (hostedPublicWebRuntime(env)) return remote;
  if (remote) return true;
  const localNativeLoopback =
    env.PAIRFI_NATIVE_ORACLE === "1" &&
    env.PAIRFI_NATIVE_DISCOVERY_LOOPBACK === "1" &&
    !env.PAIRFI_NATIVE_API_URL?.trim() &&
    token.length > 0;
  if (localNativeLoopback) return true;
  return Boolean(env.DISCOVERY_DATABASE_URL?.trim());
}

export function validateScannerRuntimeConfig(env: Record<string, string | undefined> = process.env): {
  ok: boolean;
  issues: string[];
  config: ScannerRuntimeConfig;
} {
  const config = readScannerRuntimeConfig(env);
  const issues: string[] = [];
  if (config.hostedPreview && !config.agentsApiConfigured) {
    issues.push("Hosted Preview needs the agents API before Pair Scout, DYOR, or saved scanners can read stored results.");
  }
  if (!config.hostedPreview && !config.agentsApiConfigured && !config.agentsDatabaseConfigured) {
    issues.push("Local agents storage or the agents API is required before saved scanners can persist.");
  }
  if (!config.agentsApiConfigured && !config.nativeCatalogConfigured) {
    issues.push("Pair Scout needs the native catalog or the agents API. Suggestions stay unavailable until one responds.");
  }
  if (!config.hostedPreview && !config.agentsApiConfigured && config.nativeCatalogConfigured && !config.agentsDatabaseConfigured) {
    issues.push("Pair Scout can read the native catalog, but suggestions cannot be stored until local agents storage is configured.");
  }
  if (!config.agentsApiConfigured) {
    issues.push("DYOR needs the agents API. The research panel stays unavailable until that transport is configured.");
  }
  if (!config.discoveryConfigured) {
    issues.push("Watchers and hunters need a Discovery read source. Scans cannot invent market figures when that source is missing.");
  }
  return { ok: issues.length === 0, issues, config };
}

export function reportScannerStatus(
  id: ScannerId,
  input: { config: ScannerRuntimeConfig; signedIn: boolean },
): ScannerStatusReport {
  const capability = getScannerCapability(id);
  if (id === "pair-scout") return pairScoutStatus(capability, input.config);
  if (id === "dyor") return dyorStatus(capability, input.config);
  return hunterStatus(capability, input);
}

export function reportAllScannerStatuses(input: {
  config?: ScannerRuntimeConfig;
  signedIn: boolean;
  env?: Record<string, string | undefined>;
}): ScannerStatusReport[] {
  const config = input.config ?? readScannerRuntimeConfig(input.env);
  return SCANNER_IDS.map((id) => reportScannerStatus(id, { config, signedIn: input.signedIn }));
}

function pairScoutStatus(capability: ScannerCapability, config: ScannerRuntimeConfig): ScannerStatusReport {
  if (config.agentsApiConfigured) {
    return {
      ...capability,
      availability: "ready",
      label: "Public read-only",
      detail: "Pair Scout reads indexed activity through the agents API. It does not invent a pair when that data is missing.",
    };
  }
  if (config.hostedPreview) {
    return {
      ...capability,
      availability: "unavailable",
      label: "Unavailable",
      detail: "Pair Scout on hosted preview needs the agents API. Local agents storage is not opened here. No suggestions are invented.",
    };
  }
  if (config.nativeCatalogConfigured && config.agentsDatabaseConfigured) {
    return {
      ...capability,
      availability: "ready",
      label: "Public read-only",
      detail: "Pair Scout reads the native catalog on this host. Suggestions stay empty when indexed activity is missing.",
    };
  }
  if (config.nativeCatalogConfigured && !config.agentsDatabaseConfigured) {
    return {
      ...capability,
      availability: "unavailable",
      label: "Unavailable",
      detail: "Pair Scout can read the native catalog, but suggestions cannot be stored because agents storage is not configured. No suggestions are invented.",
    };
  }
  return {
    ...capability,
    availability: "unavailable",
    label: "Unavailable",
    detail: "Pair Scout is unavailable because neither the native catalog nor the agents API is configured. No suggestions are invented.",
  };
}

function dyorStatus(capability: ScannerCapability, config: ScannerRuntimeConfig): ScannerStatusReport {
  if (config.agentsApiConfigured) {
    return {
      ...capability,
      availability: "ready",
      label: "Public read-only",
      detail: "DYOR researches a token through the agents API. Missing sections stay blank.",
    };
  }
  return {
    ...capability,
    availability: "unavailable",
    label: "Unavailable",
    detail: "DYOR is unavailable because the agents API is not configured. The research panel will not invent a report.",
  };
}

function hunterStatus(
  capability: ScannerCapability,
  input: { config: ScannerRuntimeConfig; signedIn: boolean },
): ScannerStatusReport {
  const storageReady =
    input.config.agentsApiConfigured || (!input.config.hostedPreview && input.config.agentsDatabaseConfigured);
  if (!storageReady && input.config.hostedPreview) {
    return {
      ...capability,
      availability: "unavailable",
      label: "Unavailable",
      detail: `${capability.name} cannot save or scan here because hosted agents storage is not configured. No scan results are invented.`,
    };
  }
  if (!input.signedIn) {
    return {
      ...capability,
      availability: "auth-required",
      label: "Sign in required",
      detail: `${capability.name} is a saved read-only watch. Sign in to create or manage it. Scanning still requires the agents worker.`,
    };
  }
  if (!input.config.discoveryConfigured) {
    return {
      ...capability,
      availability: "worker-required",
      label: "Worker required",
      detail: `${capability.name} can be saved after sign-in. Discovery reads are not configured, so a later scan must stay unavailable rather than invent figures. This page does not start the agents worker.`,
    };
  }
  return {
    ...capability,
    availability: "worker-required",
    label: "Worker required",
    detail: `${capability.name} can be saved after sign-in. Scheduled scans and Run Now stay queued until the agents worker is running. This page does not start that worker.`,
  };
}

export function scannerStatusContainsSecret(report: ScannerStatusReport, env: Record<string, string | undefined> = process.env): boolean {
  const serialized = JSON.stringify(report);
  for (const key of ["PAIRFI_AGENTS_API_TOKEN", "PAIRFI_NATIVE_API_TOKEN", "PAIRFI_DISCOVERY_API_TOKEN", "AGENTS_DATABASE_URL", "DISCOVERY_DATABASE_URL", "PAIRFI_AGENTS_API_URL", "PAIRFI_NATIVE_API_URL", "PAIRFI_DISCOVERY_API_URL"]) {
    const value = env[key]?.trim();
    if (value && serialized.includes(value)) return true;
  }
  return /postgres(?:ql)?:\/\/|Bearer\s/i.test(serialized);
}
