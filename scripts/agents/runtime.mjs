// Oracle credential loader. Database passwords and the bearer token stay in LoadCredential files.
import { readFileSync } from "node:fs";

const credential = (file) => file.replace("%d", process.env.CREDENTIALS_DIRECTORY ?? "");
const config = JSON.parse(readFileSync(credential(process.env.PAIRFI_AGENTS_CONFIG), "utf8"));
Object.assign(process.env, config);
delete process.env.DATABASE_URL;
delete process.env.PAIRFI_NATIVE_DATABASE_URL;
delete process.env.DISCOVERY_DATABASE_URL;
if (process.env.PAIRFI_AGENTS_TOKEN_FILE) {
  process.env.PAIRFI_AGENTS_API_TOKEN = readFileSync(credential(process.env.PAIRFI_AGENTS_TOKEN_FILE), "utf8").trim();
}
if (!process.env.NEXT_PUBLIC_RPC_URL && process.env.ROBINHOOD_RPC_URL) {
  process.env.NEXT_PUBLIC_RPC_URL = process.env.ROBINHOOD_RPC_URL;
}
process.env.HOST = "127.0.0.1";
process.env.PORT ||= "4192";
const agentsServer = await import("./server.mjs");
agentsServer.startAgentsServer();
