/** Explicitly bounded LRU. Pinned rows cannot be evicted before their batch commits. */
export class CacheCapacityError extends Error {
  constructor(message = "Live batch exceeds memory limits; retry a smaller block range") {
    super(message);
    this.name = "CacheCapacityError";
  }
}

export class BoundedLru<K, V> extends Map<K, V> {
  private pinned = new Set<K>();
  constructor(readonly limit: number) {
    super();
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("Invalid cache limit");
  }
  override get(key: K): V | undefined {
    const value = super.get(key);
    if (super.has(key)) { super.delete(key); super.set(key, value!); }
    return value;
  }
  /** Reserve capacity for misses too, before ingestion can dirty any row. */
  reserve(keys: Iterable<K>) {
    const next = new Set(keys);
    if (next.size > this.limit) throw new CacheCapacityError();
    this.pinned = next;
    let missing = 0;
    for (const key of next) if (!this.has(key)) missing++;
    this.trim(this.limit - missing);
  }
  release() { this.pinned.clear(); }
  pin(key: K) { if (!this.pinned.has(key)) this.reserve([...this.pinned, key]); }
  override set(key: K, value: V): this {
    if (!this.has(key)) this.trim(this.limit - 1);
    super.delete(key);
    return super.set(key, value);
  }
  private trim(size: number) {
    for (const key of this.keys()) {
      if (this.size <= size) break;
      if (!this.pinned.has(key)) super.delete(key);
    }
    if (this.size > size) throw new CacheCapacityError("All cache entries are pinned by an uncommitted batch");
  }
}
