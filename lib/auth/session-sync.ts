/**
 * Cookie writes must finish in order: an older POST must never land after logout's
 * DELETE. This queue is shared by the provider's refresh and logout paths.
 */
export function createSessionSync() {
  let previous: Promise<unknown> = Promise.resolve();
  return (token: string | null) => {
    const next = previous.then(async () => {
      const response = await fetch("/api/auth/session", {
        method: token ? "POST" : "DELETE",
        headers: token ? { authorization: `Bearer ${token}` } : {},
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error("Session unavailable.");
      const body = await response.json() as { authenticated?: boolean; ownerId?: string };
      if (token && (!body.authenticated || !body.ownerId)) throw new Error("Session unavailable.");
      return token ? body.ownerId! : null;
    });
    previous = next.catch(() => {});
    return next;
  };
}
