import { readNativeJson } from "@/lib/native-api";
import { mergeNativeHomeDisplay, nativeHomeRowNeedsSummary, type NativeHomeDisplaySource } from "./native-public";

/** Hydrate only missing display fields; preserve the source's metrics and timestamps. */
export async function fillFromMarketSummaries<T extends NativeHomeDisplaySource & { id?: string; source?: string }>(
  markets: T[], previewHost: string,
): Promise<T[]> {
  const queue = markets.map((row, index) => ({ row, index })).filter(({ row }) => row.source === "pairfi" && nativeHomeRowNeedsSummary(row));
  const out = markets.slice();
  let cursor = 0;
  async function worker() {
    while (cursor < queue.length) {
      const job = queue[cursor++];
      const pairId = String(job.row.id ?? "").slice("pairfi:".length);
      if (!/^0x[0-9a-fA-F]{64}$/.test(pairId)) continue;
      const body = await readNativeJson(`/api/markets/${pairId}`, previewHost);
      const market = body && typeof body === "object" && "market" in body ? (body as { market?: { status?: string | null; change24h?: number | null } }).market ?? null : null;
      out[job.index] = mergeNativeHomeDisplay(job.row, market);
    }
  }
  await Promise.all(Array.from({ length: Math.min(2, queue.length) }, () => worker()));
  return out;
}
