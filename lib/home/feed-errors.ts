import { isQuarantineStorageError, QUARANTINE_PUBLIC_UNAVAILABLE } from "@/lib/indexer/public-quarantine";

function nativeFailure(error: unknown): string {
  return isQuarantineStorageError(error) ? QUARANTINE_PUBLIC_UNAVAILABLE : "DEXOMO markets unavailable";
}

/** Keep an unavailable source distinct from a valid empty catalog. Recovery only
 * runs after a failed combined read; normal requests execute one catalog query. */
export async function readHomeSources<T>(
  native: boolean,
  discovery: boolean,
  read: (native: boolean, discovery: boolean) => Promise<T>,
): Promise<{ data: T; nativeError: string | null; discoveryError: string | null }> {
  try {
    return { data: await read(native, discovery), nativeError: null, discoveryError: null };
  } catch (error) {
    if (!native && !discovery) throw error;
    if (!native || !discovery) {
      return {
        data: await read(false, false),
        nativeError: native ? nativeFailure(error) : null,
        discoveryError: discovery ? "Discovery unavailable" : null,
      };
    }
    const [pairFi, external] = await Promise.allSettled([read(true, false), read(false, true)]);
    if (pairFi.status === "fulfilled" && external.status === "fulfilled") {
      // A transient failure must not silently drop either healthy source.
      return { data: await read(true, true), nativeError: null, discoveryError: null };
    }
    return {
      data: pairFi.status === "fulfilled" ? pairFi.value
        : external.status === "fulfilled" ? external.value : await read(false, false),
      nativeError: pairFi.status === "rejected" ? nativeFailure(pairFi.reason) : null,
      discoveryError: external.status === "rejected" ? "Discovery unavailable" : null,
    };
  }
}
