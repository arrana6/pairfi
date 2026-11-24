import { createDiscovery } from "./adapters/discovery/index.ts";
import type { DiscoveryClient } from "./adapters/discovery/types.ts";
import { createEvidence } from "./adapters/evidence/index.ts";
import type { EvidenceClient } from "./adapters/evidence/types.ts";
import { PaperVenue } from "./adapters/venue/paper.ts";
import type { ExecutionVenue } from "./adapters/venue/types.ts";
import type { ExecutionFlags } from "./config.ts";
import { TradingError } from "./domain/errors.ts";
import { seedIfEmpty } from "./db/seed.ts";
import { Store } from "./db/store.ts";
import { TradingEngine } from "./engine/trading-engine.ts";

export type TradingSystem = {
  flags: ExecutionFlags;
  store: Store;
  engine: TradingEngine;
  venue: ExecutionVenue;
  discovery: DiscoveryClient;
  evidence: EvidenceClient;
  close: () => void;
};

export function openTradingSystem(flags: ExecutionFlags, clock: () => Date = () => new Date()): TradingSystem {
  if (flags.database === "postgres") {
    throw new TradingError(
      "POSTGRES_DRIVER_NOT_BUNDLED",
      "Milestone 1 runs on SQLite so setup does not need a database daemon. The Postgres DDL is migrations/postgres/001_init.sql. Set PAIRFI_TS_DATABASE=sqlite.",
      500,
    );
  }
  const store = new Store(flags.databasePath);
  store.migrate();
  seedIfEmpty(store, flags, clock());
  const discovery = createDiscovery(flags, store);
  const evidence = createEvidence(flags, clock);
  const venue = new PaperVenue(store, clock);
  const engine = new TradingEngine(store, discovery, evidence, venue, flags, clock);
  return {
    flags,
    store,
    engine,
    venue,
    discovery,
    evidence,
    close: () => store.close(),
  };
}
