import { REGISTRY_CATEGORIES, type RegistryCategoryId } from "@/lib/product/catalog";
export type NativeFilters = { type?: RegistryCategoryId; creator?: string; offset: number; limit: number };
export class FilterError extends Error {
  constructor(public field: string, message: string) { super(message); }
}
export function parseNativeFilters(sp: URLSearchParams): NativeFilters {
  for (const key of sp.keys()) {
    if (/^utm_(source|medium|campaign|term|content)$/.test(key) || key === "gclid") continue;
    if (!["type", "creator", "offset", "limit"].includes(key)) throw new FilterError(key, "Unsupported filter");
    if (sp.getAll(key).length !== 1) throw new FilterError(key, `Repeated ${key} filter`);
  }
  const type = sp.get("type")?.trim().toUpperCase() || undefined;
  if (type && !REGISTRY_CATEGORIES.some(c => c.id === type)) throw new FilterError("type", "Unknown category filter");
  const creator = sp.get("creator")?.trim().toLowerCase() || undefined;
  if (creator && !/^0x[0-9a-f]{40}$/.test(creator)) throw new FilterError("creator", "Invalid creator address");
  const integer = (key: string, fallback: number, min: number, max: number) => {
    const raw = sp.get(key);
    if (raw === null) return fallback;
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) < min || Number(raw) > max) throw new FilterError(key, `Invalid ${key}`);
    return Number(raw);
  };
  return { type: type as RegistryCategoryId | undefined, creator, offset: integer("offset", 0, 0, Number.MAX_SAFE_INTEGER), limit: integer("limit", 25, 1, 50) };
}
export function nativeFilterQuery(filters: NativeFilters): string {
  const sp = new URLSearchParams();
  if (filters.type) sp.set("type", filters.type);
  if (filters.creator) sp.set("creator", filters.creator);
  sp.set("offset", String(filters.offset)); sp.set("limit", String(filters.limit));
  return sp.toString();
}
export function changeNativeFilter(current: URLSearchParams, key: string, value?: string): string {
  const sp = new URLSearchParams(current);
  if (value) sp.set(key, value); else sp.delete(key);
  if (key !== "offset") sp.delete("offset");
  return `/markets${sp.size ? `?${sp}` : ""}`;
}
export function nativeMarketPredicate(filters: NativeFilters) {
  return { hidden: false, ...(filters.type ? { quote: { type: filters.type } } : {}), ...(filters.creator ? { creator: filters.creator } : {}) };
}
export const nativeMarketOrder = [{ createdAt: "desc" as const }, { pairId: "asc" as const }];
