/**
 * Explicit historical V2 metrics.
 * Invoked only by `pnpm discovery:historical-metrics`.
 * It reads durable events and does not open a chain RPC client.
 * With the activation flags false, it exits before the database.
 */
import "dotenv/config";
import { pathToFileURL } from "node:url";
import { V2_EVENT_VENUE_ID } from "@/lib/discovery/historical-events";
import {
  resolveHistoricalMetricControls,
  runHistoricalMetricsLoop,
  type MetricControls,
  type MetricLoopReport,
} from "@/lib/discovery/historical-metrics";
import { commitHistoricalMetricsWindow, readHistoricalMetricCursor } from "@/lib/discovery/historical-metric-store";
import { loadCheckpoint } from "@/lib/discovery/persist";
import { prisma } from "@/lib/discovery/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import { bootDiscoveryWriter, type DiscoveryWriterConnect } from "@/lib/discovery/writer-startup";
import { DISCOVERY_WRITER_CHAIN_ID } from "@/lib/discovery/writer-controls";

export async function runDiscoveryHistoricalMetrics(controls: MetricControls): Promise<MetricLoopReport> {
  const chainId = DISCOVERY_WRITER_CHAIN_ID;
  const events = await loadCheckpoint(chainId, V2_EVENT_VENUE_ID);
  const metric = await readHistoricalMetricCursor(prisma as unknown as Prisma.TransactionClient);
  return runHistoricalMetricsLoop({
    controls,
    eventStart: events?.startBlock ?? null,
    eventLast: events?.lastBlock ?? null,
    metricLast: metric?.lastBlock ?? null,
    maxWindows: controls.maxWindows,
    deriveWindow: async (from, to) => {
      if (!events) return "unverified";
      const result = await commitHistoricalMetricsWindow({
        fromBlock: from,
        toBlock: to,
        eventLast: events.lastBlock,
      });
      return result.outcome;
    },
  });
}

export async function startDiscoveryHistoricalMetrics(hooks: {
  connect?: DiscoveryWriterConnect;
} = {}): Promise<MetricLoopReport> {
  const controls = resolveHistoricalMetricControls(process.env);
  return bootDiscoveryWriter(async () => runDiscoveryHistoricalMetrics(controls), { connect: hooks.connect });
}

async function main() {
  const report = await startDiscoveryHistoricalMetrics();
  console.log(JSON.stringify({
    source: "discovery-historical-metrics",
    stop: report.stop,
    windows: report.windows,
    metricLast: report.metricLast?.toString() ?? null,
    eventLast: report.eventLast?.toString() ?? null,
    metricsComplete: report.metricsComplete,
    priceQuoteAvailable: report.priceQuoteAvailable,
    usdAvailable: report.usdAvailable,
    sideAvailable: report.sideAvailable,
  }));
  if (report.stop !== "completed-range" && report.stop !== "caught-up-to-events" && report.stop !== "max-windows") {
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
