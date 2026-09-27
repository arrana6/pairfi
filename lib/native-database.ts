/** Native protocol state and admin session storage share this path; discovery has its own client. */
export function nativeDatabaseUrl(env: Record<string, string | undefined> = process.env): string {
  const url = env.PAIRFI_NATIVE_DATABASE_URL || env.DATABASE_URL;
  if (!url) throw new Error("PairFi native database is not configured.");
  if (url === env.DISCOVERY_DATABASE_URL) throw new Error("Native database must be separate from discovery storage.");
  const parsed = new URL(url);
  if (decodeURIComponent(parsed.pathname) === "/pairfi_discovery") throw new Error("Native database must be separate from discovery storage.");
  if (env.PAIRFI_NATIVE_ORACLE === "1" && (!env.PAIRFI_NATIVE_DATABASE_URL || parsed.pathname !== "/pairfi_native_46630")) {
    throw new Error("Oracle native mode requires pairfi_native_46630 explicitly; legacy fallback is disabled.");
  }
  return url;
}
