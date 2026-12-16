/**
 * Standalone PostgreSQL runtime probe entry.
 * Not the Discovery writer. It does not import the indexer, writer startup, writer lock, or writer fence.
 */
import { pathToFileURL } from "node:url";
import { runProbe } from "./run";

export async function main(env: Record<string, string | undefined> = process.env): Promise<void> {
  await runProbe(env);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
