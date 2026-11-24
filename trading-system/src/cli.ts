import fs from "node:fs";
import path from "node:path";
import { loadFlags } from "./config.ts";
import { rootDir } from "./paths.ts";
import { startServer } from "./http/server.ts";
import { openTradingSystem } from "./system.ts";
import { runWorker } from "./worker/loop.ts";
import { runDemo } from "./demo/run.ts";

loadEnvFile(path.join(rootDir, ".env"));

const command = process.argv[2] ?? "help";

if (command === "setup") {
  const system = openTradingSystem(loadFlags());
  const markets = system.store.listMarkets();
  console.log(
    JSON.stringify(
      {
        database: system.flags.databasePath,
        migrated: true,
        markets: markets.map((market) => ({ pairId: market.pairId, symbol: market.symbol, chainId: market.chainId, fixtureLabel: market.fixtureLabel })),
      },
      null,
      2,
    ),
  );
  system.close();
} else if (command === "serve") {
  const system = openTradingSystem(loadFlags());
  const server = await startServer(system, system.flags.httpHost, system.flags.httpPort);
  console.log(`pairfi trading terminal ${server.url}`);
  console.log(`pairfi trading api ${server.url}`);
  const stop = async () => {
    await server.close();
    system.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
} else if (command === "worker") {
  const system = openTradingSystem(loadFlags());
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  await runWorker(system, controller.signal);
  system.close();
} else if (command === "demo") {
  const report = await runDemo();
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
} else {
  console.log(`PairFi trading system

  npm run setup     migrate SQLite and seed the Robinhood testnet test book
  npm start         HTTP API (default http://127.0.0.1:4780)
  npm run worker    standalone autonomous worker
  npm run demo      end-to-end proofs for manual, copilot, and autonomous modes
  npm test          node:test suite
`);
}

function loadEnvFile(file: string): void {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index < 0) continue;
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim();
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
