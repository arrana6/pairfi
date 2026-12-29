/**
 * Read-only V3 poller dry run. Loads dotenv for DISCOVERY_RPC_URL, writes no database, and does not start the live poller.
 * Requires an explicit --from/--to range because V3 startBlock is null.
 */
import "dotenv/config";
import { pathToFileURL } from "node:url";
import { createDiscoveryClient } from "../lib/discovery/live";
import { parseV3DryRunRange, runV3PollerDryRun } from "../lib/discovery/v3-poller-dry-run";

async function main() {
  const range = parseV3DryRunRange(process.argv.slice(2));
  const report = await runV3PollerDryRun({
    client: createDiscoveryClient(),
    from: range.from,
    to: range.to,
  });
  console.log(JSON.stringify({
    from: report.from.toString(),
    to: report.to.toString(),
    blocks: report.blocks.toString(),
    requests: report.requests,
    logs: report.logs,
    elapsedMs: report.elapsedMs,
    blocksPerSec: report.blocksPerSec,
    startBlock: report.startBlock,
    livePoller: report.livePoller,
    wrote: report.wrote,
  }));
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === entry) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
