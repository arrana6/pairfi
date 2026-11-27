import path from "node:path";
import { ANVIL_DEV_PRIVATE_KEY } from "./domain/robinhood.ts";
import { rootDir } from "./paths.ts";

export type ExecutionFlags = {
  database: "sqlite" | "postgres";
  databasePath: string;
  postgresUrl: string | null;
  executionMode: "paper" | "live";
  liveAutonomousEnabled: boolean;
  productionRouteVerified: boolean;
  scopedWalletDelegationVerified: boolean;
  discoverySource: "fixture" | "http";
  discoveryBaseUrl: string | null;
  evidenceSource: "fixture" | "http";
  evidenceBaseUrl: string | null;
  httpHost: string;
  httpPort: number;
  workerPollMs: number;
  quoteTtlMs: number;
  marketMaxAgeMs: number;
  delegationRegistry: string | null;
  paperSignerKey: string;
};

function boolEnv(name: string, fallback = false): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(raw.trim().toLowerCase());
}

function sourceEnv(name: string): "fixture" | "http" {
  return (process.env[name] ?? "fixture").trim().toLowerCase() === "http" ? "http" : "fixture";
}

export function loadFlags(overrides: Partial<ExecutionFlags> = {}): ExecutionFlags {
  const databasePath = process.env.PAIRFI_TS_DATABASE_PATH
    ? path.resolve(process.env.PAIRFI_TS_DATABASE_PATH)
    : path.join(rootDir, "data", "trading.sqlite");
  const flags: ExecutionFlags = {
    database: (process.env.PAIRFI_TS_DATABASE ?? "sqlite").trim().toLowerCase() === "postgres" ? "postgres" : "sqlite",
    databasePath,
    postgresUrl: process.env.PAIRFI_TS_POSTGRES_URL?.trim() || null,
    executionMode: (process.env.PAIRFI_TS_EXECUTION_MODE ?? "paper").trim().toLowerCase() === "live" ? "live" : "paper",
    liveAutonomousEnabled: boolEnv("PAIRFI_TS_LIVE_AUTONOMOUS"),
    productionRouteVerified: boolEnv("PAIRFI_TS_PRODUCTION_ROUTE_VERIFIED"),
    scopedWalletDelegationVerified: boolEnv("PAIRFI_TS_SCOPED_WALLET_DELEGATION_VERIFIED"),
    discoverySource: sourceEnv("PAIRFI_TS_DISCOVERY_SOURCE"),
    discoveryBaseUrl: process.env.PAIRFI_TS_DISCOVERY_BASE_URL?.trim() || null,
    evidenceSource: sourceEnv("PAIRFI_TS_EVIDENCE_SOURCE"),
    evidenceBaseUrl: process.env.PAIRFI_TS_EVIDENCE_BASE_URL?.trim() || null,
    httpHost: process.env.PAIRFI_TS_HTTP_HOST?.trim() || "127.0.0.1",
    httpPort: Number(process.env.PAIRFI_TS_HTTP_PORT ?? 4780),
    workerPollMs: Number(process.env.PAIRFI_TS_WORKER_POLL_MS ?? 1000),
    quoteTtlMs: Number(process.env.PAIRFI_TS_QUOTE_TTL_MS ?? 60_000),
    marketMaxAgeMs: Number(process.env.PAIRFI_TS_MARKET_MAX_AGE_MS ?? 30 * 60 * 1000),
    delegationRegistry: process.env.PAIRFI_TS_DELEGATION_REGISTRY?.trim() || null,
    paperSignerKey: process.env.PAIRFI_TS_PAPER_SIGNER_KEY?.trim() || ANVIL_DEV_PRIVATE_KEY,
  };
  return { ...flags, ...overrides };
}

export type LiveGateResult =
  | { ok: true }
  | { ok: false; code: "LIVE_AUTONOMOUS_GATE_CLOSED"; unmet: string[] };

/** Live autonomous execution is rejected unless every readiness check is explicitly true. */
export function liveAutonomousGate(flags: ExecutionFlags): LiveGateResult {
  const unmet: string[] = [];
  if (flags.executionMode !== "live") unmet.push("PAIRFI_TS_EXECUTION_MODE is not live");
  if (!flags.liveAutonomousEnabled) unmet.push("PAIRFI_TS_LIVE_AUTONOMOUS is not true");
  if (!flags.productionRouteVerified) unmet.push("PAIRFI_TS_PRODUCTION_ROUTE_VERIFIED is not true");
  if (!flags.scopedWalletDelegationVerified) unmet.push("PAIRFI_TS_SCOPED_WALLET_DELEGATION_VERIFIED is not true");
  if (unmet.length > 0) return { ok: false, code: "LIVE_AUTONOMOUS_GATE_CLOSED", unmet };
  return { ok: true };
}
