#!/usr/bin/env node
/**
 * Free a TCP listen port safely on macOS/Linux.
 * Only targets LISTEN sockets on 127.0.0.1 / ::1 / * for the chosen port.
 * Prefers SIGTERM, then SIGKILL. Refuses to kill non-node listeners unless --force.
 *
 * Usage:
 *   node scripts/local/free-port.mjs [port] [--force] [--dry-run]
 *   PAIRFI_LOCAL_PORT=4174 node scripts/local/free-port.mjs
 */
import { spawnSync } from "node:child_process";

const DEFAULT_PORT = 4174;

export function parsePort(raw, fallback = DEFAULT_PORT) {
  const value = Number(raw ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`Invalid port: ${raw}`);
  }
  return value;
}

function lsofListeners(port) {
  const result = spawnSync(
    "lsof",
    ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpc"],
    { encoding: "utf8" },
  );
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(result.stderr?.trim() || "lsof failed");
  }
  const text = result.stdout || "";
  const listeners = [];
  let current = null;
  for (const line of text.split("\n")) {
    if (!line) continue;
    const tag = line[0];
    const value = line.slice(1);
    if (tag === "p") {
      if (current?.pid) listeners.push(current);
      current = { pid: Number(value), command: "" };
    } else if (tag === "c" && current) {
      current.command = value;
    }
  }
  if (current?.pid) listeners.push(current);
  return listeners.filter((row) => Number.isInteger(row.pid) && row.pid > 0);
}

function isNodeish(command) {
  const name = (command || "").toLowerCase();
  return (
    name === "node" ||
    name === "nodejs" ||
    name.includes("next") ||
    name === "pnpm" ||
    name === "npm" ||
    name === "yarn" ||
    name === "tsx"
  );
}

function sleepSync(ms) {
  spawnSync(process.execPath, ["-e", `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,${ms})`], {
    stdio: "ignore",
  });
}

/**
 * @param {number} port
 * @param {{ force?: boolean, dryRun?: boolean, log?: (msg: string) => void }} [opts]
 * @returns {{ freed: boolean, killed: Array<{ pid: number, command: string }> }}
 */
export function freePort(port, opts = {}) {
  const log = opts.log ?? ((msg) => console.log(msg));
  const force = Boolean(opts.force);
  const dryRun = Boolean(opts.dryRun);
  const listeners = lsofListeners(port);

  if (listeners.length === 0) {
    log(`port ${port}: free`);
    return { freed: true, killed: [] };
  }

  for (const listener of listeners) {
    if (!force && !isNodeish(listener.command)) {
      throw new Error(
        `port ${port}: refusing to kill pid ${listener.command} (${listener.pid}); pass --force if intentional`,
      );
    }
  }

  if (dryRun) {
    for (const listener of listeners) {
      log(`port ${port}: dry-run would signal ${listener.command} pid=${listener.pid}`);
    }
    return { freed: false, killed: [] };
  }

  const killed = [];
  for (const listener of listeners) {
    log(`port ${port}: SIGTERM ${listener.command} pid=${listener.pid}`);
    try {
      process.kill(listener.pid, "SIGTERM");
      killed.push(listener);
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ESRCH") {
        continue;
      }
      throw error;
    }
  }

  for (let attempt = 0; attempt < 20; attempt += 1) {
    sleepSync(100);
    if (lsofListeners(port).length === 0) {
      log(`port ${port}: freed`);
      return { freed: true, killed };
    }
  }

  for (const listener of lsofListeners(port)) {
    log(`port ${port}: SIGKILL ${listener.command} pid=${listener.pid}`);
    try {
      process.kill(listener.pid, "SIGKILL");
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ESRCH") {
        continue;
      }
      throw error;
    }
  }

  sleepSync(200);
  const remaining = lsofListeners(port);
  if (remaining.length > 0) {
    throw new Error(
      `port ${port}: still listening after SIGKILL (${remaining
        .map((row) => `${row.command}:${row.pid}`)
        .join(", ")})`,
    );
  }
  log(`port ${port}: freed`);
  return { freed: true, killed };
}

function main() {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const dryRun = args.includes("--dry-run");
  const positional = args.find((arg) => !arg.startsWith("-"));
  const port = parsePort(positional ?? process.env.PAIRFI_LOCAL_PORT, DEFAULT_PORT);
  freePort(port, { force, dryRun });
}

const isDirect =
  process.argv[1] &&
  (process.argv[1].endsWith("/free-port.mjs") || process.argv[1].endsWith("free-port.mjs"));

if (isDirect) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
