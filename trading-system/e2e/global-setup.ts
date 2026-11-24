import fs from "node:fs";

/** Artifact directory only. The web server command creates a clean database before it listens. */
export default function globalSetup(): void {
  fs.mkdirSync("/opt/cursor/artifacts", { recursive: true });
}
