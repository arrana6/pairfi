#!/usr/bin/env node
/**
 * Free a local port, start `next dev --webpack`, wait for Ready, optionally
 * wait for the first /discovery HTTP 200, then print warm status.
 *
 * Does not touch the node_modules symlink. Prefer this over bare `next dev`
 * when node_modules points outside the repo (Turbopack fails on that layout).
 *
 * Usage (one command):
 *   node scripts/local/webpack-warm-dev.mjs
 *
 * Options / env:
 *   --port N                 PAIRFI_LOCAL_PORT (default 4174)
 *   --host H                 PAIRFI_LOCAL_HOST (default 127.0.0.1)
 *   --path /discovery        PAIRFI_LOCAL_WARM_PATH (default /discovery)
 *   --no-discovery           skip the /discovery 200 wait
 *   --ready-timeout-ms N     default 900000 (15m) — first webpack compile is slow
 *   --discovery-timeout-ms N default 900000 (15m)
 *   --force-port             pass --force to free-port for non-node listeners
 *   --keep-alive             leave the server running (default); --exit-after-warm kills it
 *   --detach-after-warm      after warm, exit this helper and leave Next running
 *                            (for agent/CI shells that SIGTERM the parent job)
 *
 * Keep-alive notes:
 *   Next is spawned in its own process group. Default keep-alive: parent stays
 *   alive until Ctrl+C / SIGTERM and reaps the group + frees the port. Do not treat
 *   an early Next CLI exit as success — that previously left hung LISTEN orphans.
 *   Use --detach-after-warm when the parent shell will be torn down after warm.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { freePort, parsePort } from "./free-port.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 4174;
const DEFAULT_WARM_PATH = "/discovery";
const DEFAULT_READY_TIMEOUT_MS = 900_000;
const DEFAULT_DISCOVERY_TIMEOUT_MS = 900_000;

function usage() {
  console.log(`Usage: node scripts/local/webpack-warm-dev.mjs [options]

  --port N                   listen port (default ${DEFAULT_PORT})
  --host H                   bind host (default ${DEFAULT_HOST})
  --path /discovery          warm path (default ${DEFAULT_WARM_PATH})
  --no-discovery             skip waiting for first /discovery 200
  --ready-timeout-ms N       Ready deadline (default ${DEFAULT_READY_TIMEOUT_MS})
  --discovery-timeout-ms N   /discovery 200 deadline (default ${DEFAULT_DISCOVERY_TIMEOUT_MS})
  --force-port               free non-node listeners too
  --exit-after-warm          stop Next after warm status (default: keep running)
  --detach-after-warm        exit helper after warm; leave Next running (agent/CI)
  --help                     show this help
`);
}

function argValue(args, name, envName, fallback) {
  const idx = args.indexOf(name);
  if (idx >= 0) {
    const value = args[idx + 1];
    if (!value || value.startsWith("-")) throw new Error(`${name} requires a value`);
    return value;
  }
  if (envName && process.env[envName] != null && process.env[envName] !== "") {
    return process.env[envName];
  }
  return fallback;
}

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    usage();
    process.exit(0);
  }
  const port = parsePort(argValue(args, "--port", "PAIRFI_LOCAL_PORT", String(DEFAULT_PORT)));
  const host = String(argValue(args, "--host", "PAIRFI_LOCAL_HOST", DEFAULT_HOST));
  const warmPath = String(argValue(args, "--path", "PAIRFI_LOCAL_WARM_PATH", DEFAULT_WARM_PATH));
  const readyTimeoutMs = Number(
    argValue(args, "--ready-timeout-ms", "PAIRFI_LOCAL_READY_TIMEOUT_MS", String(DEFAULT_READY_TIMEOUT_MS)),
  );
  const discoveryTimeoutMs = Number(
    argValue(
      args,
      "--discovery-timeout-ms",
      "PAIRFI_LOCAL_DISCOVERY_TIMEOUT_MS",
      String(DEFAULT_DISCOVERY_TIMEOUT_MS),
    ),
  );
  if (!Number.isFinite(readyTimeoutMs) || readyTimeoutMs < 1_000) {
    throw new Error("ready timeout must be >= 1000 ms");
  }
  if (!Number.isFinite(discoveryTimeoutMs) || discoveryTimeoutMs < 1_000) {
    throw new Error("discovery timeout must be >= 1000 ms");
  }
  if (!warmPath.startsWith("/")) throw new Error("warm path must start with /");
  const exitAfterWarm = args.includes("--exit-after-warm");
  const detachAfterWarm =
    args.includes("--detach-after-warm") || process.env.PAIRFI_LOCAL_DETACH_AFTER_WARM === "1";
  if (exitAfterWarm && detachAfterWarm) {
    throw new Error("use only one of --exit-after-warm or --detach-after-warm");
  }
  return {
    port,
    host,
    warmPath,
    readyTimeoutMs,
    discoveryTimeoutMs,
    waitDiscovery: !args.includes("--no-discovery") && process.env.PAIRFI_LOCAL_NO_DISCOVERY !== "1",
    forcePort: args.includes("--force-port"),
    exitAfterWarm,
    detachAfterWarm,
  };
}

function resolveNextBin() {
  const require = createRequire(pathToFileURL(path.join(root, "package.json")).href);
  return require.resolve("next/dist/bin/next");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForReady(child, logs, timeoutMs) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      if (/Ready in/i.test(logs.text) || /✓ Ready/i.test(logs.text) || /- Local:/i.test(logs.text)) {
        clearInterval(timer);
        resolve(Date.now() - started);
        return;
      }
      if (Date.now() - started >= timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for Next Ready after ${timeoutMs} ms.\n${tail(logs.text)}`));
      }
    };
    const timer = setInterval(check, 200);
    child.once("exit", (code, signal) => {
      clearInterval(timer);
      reject(new Error(`next exited before Ready (code=${code} signal=${signal}).\n${tail(logs.text)}`));
    });
    check();
  });
}

function tail(text, max = 4000) {
  if (text.length <= max) return text;
  return text.slice(text.length - max);
}

async function waitForDiscovery(baseUrl, warmPath, timeoutMs) {
  const url = `${baseUrl}${warmPath}`;
  const started = Date.now();
  let lastStatus = "000";
  let attempts = 0;
  while (Date.now() - started < timeoutMs) {
    attempts += 1;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      const response = await fetch(url, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { accept: "text/html,*/*" },
      });
      clearTimeout(timer);
      lastStatus = String(response.status);
      // Drain body so sockets close cleanly during compile storms.
      await response.arrayBuffer().catch(() => undefined);
      if (response.status === 200) {
        return {
          ok: true,
          status: 200,
          attempts,
          elapsedMs: Date.now() - started,
          url,
        };
      }
    } catch {
      lastStatus = "000";
    }
    if (attempts === 1 || attempts % 10 === 0) {
      console.log(`warm ${warmPath}: attempt ${attempts} status=${lastStatus} (first compile can take minutes)`);
    }
    await sleep(2_000);
  }
  return {
    ok: false,
    status: Number(lastStatus) || 0,
    attempts,
    elapsedMs: Date.now() - started,
    url,
  };
}

function printWarmStatus(report) {
  console.log("");
  console.log("=== webpack warm status ===");
  console.log(`mode: next dev --webpack`);
  console.log(`base: ${report.baseUrl}`);
  console.log(`port freed: ${report.portFreed}`);
  console.log(`Ready: yes (${report.readyMs} ms)`);
  if (report.discovery) {
    console.log(
      `warm ${report.discovery.path}: ${report.discovery.ok ? "200" : `FAIL status=${report.discovery.status}`} ` +
        `(${report.discovery.attempts} attempts, ${report.discovery.elapsedMs} ms)`,
    );
  } else {
    console.log("warm /discovery: skipped");
  }
  console.log(`pid: ${report.pid}`);
  console.log(`keep alive: ${report.keepAlive ? "yes" : "no"}`);
  console.log("===========================");
}

async function main() {
  const opts = parseArgs(process.argv);
  const baseUrl = `http://${opts.host}:${opts.port}`;

  console.log(`repo: ${root}`);
  console.log(`binding ${opts.host}:${opts.port}`);
  console.log("note: first webpack compile often takes minutes (~11k modules); early curl=000 is expected");

  freePort(opts.port, { force: opts.forcePort });

  const nextBin = resolveNextBin();
  const logs = { text: "" };
  // Own process group so keep-alive shutdown / free-port can reap Next workers
  // instead of leaving a hung LISTEN orphan when the CLI wrapper exits.
  const child = spawn(
    process.execPath,
    [nextBin, "dev", "--webpack", "-H", opts.host, "-p", String(opts.port)],
    {
      cwd: root,
      env: { ...process.env, FORCE_COLOR: process.env.FORCE_COLOR ?? "0" },
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    },
  );

  const onChunk = (chunk) => {
    const text = String(chunk);
    logs.text += text;
    process.stdout.write(text);
  };
  child.stdout.on("data", onChunk);
  child.stderr.on("data", onChunk);

  let shuttingDown = false;
  const killTree = (signal = "SIGTERM") => {
    if (!child.pid) return;
    try {
      // Negative PID = process group (detached spawn above).
      process.kill(-child.pid, signal);
    } catch {
      try {
        child.kill(signal);
      } catch {
        // ignore
      }
    }
  };
  const shutdown = async (signal = "SIGTERM") => {
    if (shuttingDown) return;
    shuttingDown = true;
    killTree(signal);
    // Reap anything still bound to the port (Next webpack workers).
    try {
      freePort(opts.port, { force: opts.forcePort });
    } catch {
      // ignore
    }
  };
  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  try {
    const readyMs = await waitForReady(child, logs, opts.readyTimeoutMs);
    console.log(`Ready observed in ${readyMs} ms`);

    let discovery = null;
    if (opts.waitDiscovery) {
      discovery = {
        path: opts.warmPath,
        ...(await waitForDiscovery(baseUrl, opts.warmPath, opts.discoveryTimeoutMs)),
      };
      if (!discovery.ok) {
        printWarmStatus({
          baseUrl,
          portFreed: true,
          readyMs,
          discovery,
          pid: child.pid,
          keepAlive: !opts.exitAfterWarm,
        });
        throw new Error(
          `Timed out waiting for ${discovery.url} HTTP 200 (last status=${discovery.status}). ` +
            `Server may still be compiling; retry curl ${discovery.url}`,
        );
      }
    }

    printWarmStatus({
      baseUrl,
      portFreed: true,
      readyMs,
      discovery,
      pid: child.pid,
      keepAlive: !opts.exitAfterWarm,
    });

    if (opts.exitAfterWarm) {
      await shutdown("SIGTERM");
      await sleep(500);
      process.exit(0);
    }

    if (opts.detachAfterWarm) {
      // Leave Next running after this helper exits (agent/CI shells often
      // SIGTERM the parent job right after warm status matches).
      process.removeAllListeners("SIGINT");
      process.removeAllListeners("SIGTERM");
      child.stdout?.removeAllListeners("data");
      child.stderr?.removeAllListeners("data");
      child.stdout?.unref?.();
      child.stderr?.unref?.();
      child.unref();
      console.log(`server warm at ${baseUrl}${opts.warmPath} — detached (pid ${child.pid})`);
      console.log(`stop later: node scripts/local/free-port.mjs ${opts.port}`);
      process.exit(0);
    }

    // Keep parent alive until signal. Do NOT exit when the Next CLI wrapper
    // reports code 0 — that previously orphaned a hung LISTEN worker.
    console.log(`server warm at ${baseUrl}${opts.warmPath} — Ctrl+C to stop`);
    console.log(
      "keep-alive: parent waits on signals; process group is reaped on stop " +
        "(avoids orphaned hung listeners after warm status).",
    );
    await new Promise((resolve, reject) => {
      const onChildExit = (code, signal) => {
        if (shuttingDown) {
          resolve(undefined);
          return;
        }
        // Unexpected exit while keep-alive: clean port and fail loudly.
        void shutdown("SIGTERM").finally(() => {
          reject(
            new Error(
              `next exited unexpectedly while keep-alive (code=${code} signal=${signal}). ` +
                `Port ${opts.port} was freed to avoid a hung LISTEN orphan.`,
            ),
          );
        });
      };
      child.once("exit", onChildExit);
      // Stay pinned even if the child handle is quiet; signals call shutdown.
      const stayAlive = setInterval(() => {}, 60_000);
      const clearStay = () => clearInterval(stayAlive);
      process.once("SIGINT", clearStay);
      process.once("SIGTERM", clearStay);
    });
  } catch (error) {
    await shutdown("SIGTERM");
    throw error;
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
