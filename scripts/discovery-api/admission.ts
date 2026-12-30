/**
 * Bounded admission for the Discovery API: at most `maxActive` requests run, at most `maxQueued` more wait
 * (FIFO) and each waiter gives up after `maxQueueWaitMs` or when its client disconnects. Everything beyond
 * that is refused at once (the caller answers 429). The decision to run / queue / refuse is synchronous, so
 * a burst is classified deterministically. There is no retry loop and no unbounded wait.
 */
export type AdmissionLimits = { maxActive: number; maxQueued: number; maxQueueWaitMs: number };
export type Slot = { waitedMs: number; release(): void };
type Waiter = { since: number; grant(slot: Slot): void };

export function createAdmission(limits: AdmissionLimits) {
  let active = 0;
  const queue: Waiter[] = [];
  const makeSlot = (since: number): Slot => {
    let released = false;
    return { waitedMs: Math.round(performance.now() - since), release() { if (released) return; released = true; active--; pump(); } };
  };
  function pump() {
    while (active < limits.maxActive && queue.length > 0) {
      const waiter = queue.shift()!;
      active++;
      waiter.grant(makeSlot(waiter.since));
    }
  }
  return {
    /** A slot, or null when refused: queue full, waited too long, or the client left. */
    acquire(signal?: AbortSignal): Promise<Slot | null> {
      const since = performance.now();
      if (signal?.aborted) return Promise.resolve(null);
      if (active < limits.maxActive && queue.length === 0) { active++; return Promise.resolve(makeSlot(since)); }
      if (queue.length >= limits.maxQueued) return Promise.resolve(null);
      return new Promise<Slot | null>((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const leave = () => { const i = queue.indexOf(waiter); if (i >= 0) queue.splice(i, 1); clearTimeout(timer); signal?.removeEventListener('abort', onAbort); };
        const onAbort = () => { leave(); resolve(null); };
        const waiter: Waiter = { since, grant: (slot) => { leave(); resolve(slot); } };
        queue.push(waiter);
        timer = setTimeout(() => { leave(); resolve(null); }, limits.maxQueueWaitMs);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    },
    snapshot: () => ({ active, queued: queue.length }),
  };
}
