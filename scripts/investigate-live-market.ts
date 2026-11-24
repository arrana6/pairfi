import { readFileSync } from "node:fs";
import { resolveIntelligenceSource } from "../lib/intelligence/evidence/source";
import { readInvestigation, startInvestigation } from "../lib/intelligence/evidence/service";
import { resolveInvestigationStore } from "../lib/intelligence/evidence/database";
import type { MarketKey } from "../lib/intelligence/evidence/types";
import { needsProofResume } from "../lib/terminal/ai-investigation";

async function main() {
const envFile = new URL("../.local/discovery-read.env", import.meta.url);
let envText = "";
try {
  envText = readFileSync(envFile, "utf8");
} catch {
  envText = "";
}
for (const line of envText.split("\n")) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const eq = trimmed.indexOf("=");
  if (eq <= 0) continue;
  process.env[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
}
process.env.PAIRFI_INTELLIGENCE_DISCOVERY = "readonly";
process.env.INTELLIGENCE_DATABASE_URL ??= "postgresql://pairfi_evidence@127.0.0.1:54329/pairfi_evidence_dev";

const market: MarketKey = {
  chainId: 4663,
  venueId: "uniswap-v2",
  poolId: "0x4dcc8e981e608510d576744f137b93b65affe7dd",
};

const store = await resolveInvestigationStore();
const source = await resolveIntelligenceSource();
const idempotencyKey = "rumor-weth-terminal-9a";
let created = await startInvestigation({
  ownerId: "evidence-live-read",
  market,
  nowMs: Date.now(),
  windowMs: 60 * 60_000,
  source,
  idempotencyKey,
  store,
});
for (let attempt = 1; created.report && needsProofResume(created.report) && attempt < 6; attempt += 1) {
  created = await startInvestigation({
    ownerId: "evidence-live-read",
    market,
    nowMs: Date.now(),
    windowMs: 60 * 60_000,
    source,
    idempotencyKey,
    store,
  });
}
if (!created.report) {
  console.log(JSON.stringify({ httpStatus: created.httpStatus, error: created.error }));
  process.exit(1);
}
const loaded = await readInvestigation("evidence-live-read", created.report.id, store);
const report = loaded?.report ?? created.report;
const summary = {
  httpStatus: created.httpStatus,
  id: report.id,
  status: report.status,
  persistence: report.persistence,
  health: report.health.status,
  healthReasons: report.health.reasons,
  lagBlocks: report.health.lagBlocks,
  checkpointAgeMs: report.health.checkpointAgeMs,
  swapCoverage: report.dataQuality.swapCoverage,
  historyGap: report.dataQuality.historyGap,
  proofProgress: report.proofProgress
    ? { done: report.proofProgress.done, verified: report.proofProgress.verified, remaining: report.proofProgress.remaining, invalidated: report.proofProgress.invalidated }
    : null,
  stages: report.stages.map((stage) => ({ name: stage.name, status: stage.status })),
  findings: [...report.sections.priceAndVolume, ...report.sections.liquidity, ...report.sections.wallets, ...report.sections.tokenRisk].map((finding) => ({
    kind: finding.kind,
    status: finding.status,
    statement: finding.statement,
  })),
  evidenceCategories: [...new Set(report.evidence.map((record) => record.category))],
  limitations: report.limitations,
  notes: report.dataQuality.notes,
  retrieved: loaded?.report.id === report.id,
  executionAllowed: report.executionAllowed,
};
console.log(JSON.stringify(summary, null, 2));
}

void main();
