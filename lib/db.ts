import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/lib/generated/prisma/client";
import { nativeDatabaseUrl } from "@/lib/native-database";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Prisma as PrismaTypes } from "@/lib/generated/prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function createClient() {
  const connectionString = nativeDatabaseUrl();
  const adapter = new PrismaPg({ connectionString, connectionTimeoutMillis: 1000, idleTimeoutMillis: 10_000, max: 2, options: "-c statement_timeout=3500 -c application_name=pairfi_native" });
  return new PrismaClient({ adapter });
}

let client: PrismaClient | undefined;
const transaction = new AsyncLocalStorage<PrismaTypes.TransactionClient>();
function database() {
  // The inherited Preview DATABASE_URL must never be opened on Vercel.
  if (process.env.VERCEL === "1") {
    throw new Error("Hosted Preview cannot open DATABASE_URL. Native and discovery data stay on the remote APIs.");
  }
  // Remote Preview requests must never open the old native DATABASE_URL.
  if (process.env.PAIRFI_NATIVE_API_URL) throw new Error("Native Preview storage is accessed through the native API only.");
  client ??= globalForPrisma.prisma ?? createClient();
  if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = client;
  return client;
}
export const prisma = new Proxy({} as PrismaClient, {
  get(_target, key) {
    const current = transaction.getStore() ?? database();
    const value = Reflect.get(current, key);
    return typeof value === "function" ? value.bind(current) : value;
  },
});

/** Commit event effects and their checkpoint together; a retry cannot double-count transfers. */
export function withNativeTransaction<T>(fn: () => Promise<T>) {
  return database().$transaction((tx) => transaction.run(tx, fn), { timeout: 60_000, maxWait: 1000 });
}

export { Prisma } from "@/lib/generated/prisma/client";
