import { AsyncLocalStorage } from "node:async_hooks";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "@/lib/generated/prisma/client";

let client: PrismaClient | undefined;
const transaction = new AsyncLocalStorage<Prisma.TransactionClient>();
function transferClient() {
  const url = process.env.TRANSFER_DATABASE_URL?.trim();
  if (!url) throw new Error("TRANSFER_DATABASE_URL is not configured.");
  const parsed = new URL(url);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)) throw new Error("Transfer storage requires PostgreSQL.");
  if (!["localhost", "127.0.0.1"].includes(parsed.hostname) && process.env.TRANSFER_DATABASE_ALLOW_REMOTE !== "1") throw new Error("Remote transfer storage must be explicitly enabled.");
  client ??= new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 2, connectionTimeoutMillis: 1000, idleTimeoutMillis: 10_000, options: "-c statement_timeout=3500 -c application_name=pairfi_transfers" }) });
  return client;
}

/** Explicit transfer storage works even when native markets are read over the API.
 * Local legacy indexers can retain their existing storage configuration.
 */
export async function transferDatabase() {
  if (!process.env.TRANSFER_DATABASE_URL?.trim()) {
    const { prisma, withNativeTransaction } = await import("@/lib/db");
    return { prisma, withTransferTransaction: withNativeTransaction };
  }
  const prisma = new Proxy({} as PrismaClient, { get(_target, key) {
    const current = transaction.getStore() ?? transferClient();
    const value = Reflect.get(current, key);
    return typeof value === "function" ? value.bind(current) : value;
  } });
  return { prisma, withTransferTransaction: <T>(fn: () => Promise<T>) => transferClient().$transaction((tx) => transaction.run(tx, fn), { timeout: 60_000, maxWait: 1000 }) };
}
