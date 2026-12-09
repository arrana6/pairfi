import { getMemoryStore } from "@/lib/dexomo/memory-store";
import type { TradingStore } from "@/lib/dexomo/store";

export async function getTradingStore(): Promise<TradingStore> {
  if ((process.env.DEXOMO_PAPER_STORE ?? "").trim().toLowerCase() === "memory") return getMemoryStore();
  const { createPrismaTradingStore } = await import("@/lib/dexomo/prisma-store");
  return createPrismaTradingStore();
}
