import fs from "node:fs";
import path from "node:path";
import { TradingError } from "../../domain/errors.ts";
import { FIXTURE_EVIDENCE } from "../../domain/robinhood.ts";
import { fixturesDir } from "../../paths.ts";
import type { EvidenceBundle, EvidenceClient } from "./types.ts";

type FixtureFile = {
  fixtureLabel: string;
  bundles: Array<{
    marketId: string;
    signals: EvidenceBundle["signals"];
    citations: EvidenceBundle["citations"];
    riskNotes: string[];
  }>;
};

export class FixtureEvidenceClient implements EvidenceClient {
  readonly source = "fixture" as const;
  readonly fixtureLabel = FIXTURE_EVIDENCE;
  private readonly file: FixtureFile;
  private readonly clock: () => Date;

  constructor(clock: () => Date = () => new Date()) {
    this.clock = clock;
    this.file = JSON.parse(fs.readFileSync(path.join(fixturesDir, "evidence-bundles.json"), "utf8")) as FixtureFile;
  }

  async analyze(marketId: string, metrics: EvidenceBundle["metrics"]): Promise<EvidenceBundle> {
    const found = this.file.bundles.find((bundle) => bundle.marketId.toLowerCase() === marketId.toLowerCase());
    if (!found) {
      throw new TradingError("EVIDENCE_NOT_FOUND", "No fixture evidence bundle for this market", 404);
    }
    return {
      marketId: found.marketId.toLowerCase(),
      generatedAt: this.clock().toISOString(),
      source: "fixture",
      fixtureLabel: this.file.fixtureLabel,
      metrics,
      signals: found.signals,
      citations: found.citations,
      riskNotes: found.riskNotes,
    };
  }
}
