interface CacheEntry<Value> {
  value: Value;
  expiresAt: number;
}

/** Bounded TTL cache that coalesces overlapping loads, including batch loads. */
export class BatchCache<Key, Value> {
  private readonly entries = new Map<Key, CacheEntry<Value>>();
  private readonly pending = new Map<Key, Promise<Map<Key, Value>>>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries: number,
  ) {}

  async getMany(
    keys: Key[],
    load: (keys: Key[]) => Promise<Map<Key, Value>>,
  ): Promise<Map<Key, Value>> {
    const values = new Map<Key, Value>();
    const missing: Key[] = [];
    const uniqueKeys = [...new Set(keys)];

    for (const key of uniqueKeys) {
      const cached = this.entries.get(key);
      if (cached && cached.expiresAt > Date.now()) {
        this.entries.delete(key);
        this.entries.set(key, cached);
        values.set(key, cached.value);
      } else {
        if (cached) this.entries.delete(key);
        if (!this.pending.has(key)) missing.push(key);
      }
    }

    if (missing.length > 0) this.startLoad(missing, load);

    await Promise.all(
      uniqueKeys.map(async (key) => {
        if (values.has(key)) return;
        const loaded = await this.pending.get(key);
        const value = loaded?.get(key);
        if (value !== undefined) values.set(key, value);
      }),
    );
    return values;
  }

  private startLoad(
    keys: Key[],
    load: (keys: Key[]) => Promise<Map<Key, Value>>,
  ): void {
    const batch = Promise.resolve()
      .then(() => load(keys))
      .then((loaded) => {
        for (const key of keys) {
          const value = loaded.get(key);
          if (value !== undefined) this.set(key, value);
        }
        return loaded;
      })
      .finally(() => {
        for (const key of keys) this.pending.delete(key);
      });
    for (const key of keys) this.pending.set(key, batch);
  }

  private set(key: Key, value: Value): void {
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: Date.now() + this.ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) return;
      this.entries.delete(oldest.value);
    }
  }
}
