type SourceInfo = { meta?: { sources?: string[]; warnings?: string[]; chainId?: number }; available?: boolean };
export function withPublicData<T extends object>(data: T, scope: string, issues: string[] = []) {
  const info = data as SourceInfo;
  const warnings = info.meta?.warnings ?? [];
  const sources = info.meta?.sources ?? ["indexer"];
  return { ...data, publicData: { available: info.available !== false && !sources.includes("none"), source: `PairFi · ${info.meta?.chainId ?? "Native"} · ${sources.join(", ")}`, coverage: warnings.length ? "partial" : "complete", scope, asOf: null, issues } };
}
