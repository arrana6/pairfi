import type { ExecutionFlags } from "../../config.ts";
import { FixtureEvidenceClient } from "./fixture.ts";
import { HttpEvidenceClient } from "./http.ts";
import type { EvidenceClient } from "./types.ts";

export function createEvidence(flags: ExecutionFlags, clock: () => Date = () => new Date()): EvidenceClient {
  if (flags.evidenceSource === "http") return new HttpEvidenceClient(flags.evidenceBaseUrl ?? "");
  return new FixtureEvidenceClient(clock);
}

export type { EvidenceBundle, EvidenceClient } from "./types.ts";
