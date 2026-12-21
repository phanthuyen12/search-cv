/**
 * Lightweight In-Memory TTL + LRU Cache
 * Reduces duplicate Google CSE / Serper API calls and speeds up repeated searches.
 */

class TTLCache {
  constructor({ maxEntries = 300, defaultTtlMs = 10 * 60 * 1000 } = {}) {
    this.maxEntries = maxEntries;
    this.defaultTtlMs = defaultTtlMs;
    this.map = new Map();
    this.hits = 0;
    this.misses = 0;
  }

  get(key) {
    const entry = this.map.get(key);
    if (!entry) {
      this.misses++;
      return null;
    }
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      this.misses++;
      return null;
    }
    // Refresh LRU order
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits++;
    return entry.value;
  }

  set(key, value, ttlMs = this.defaultTtlMs) {
    if (this.map.has(key)) this.map.delete(key);
    while (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      this.map.delete(oldestKey);
    }
    this.map.set(key, {
      value,
      expiresAt: Date.now() + ttlMs
    });
  }

  clear() {
    const prevSize = this.map.size;
    this.map.clear();
    return prevSize;
  }

  stats() {
    const now = Date.now();
    let active = 0;
    for (const [k, v] of this.map.entries()) {
      if (now > v.expiresAt) this.map.delete(k);
      else active++;
    }
    const total = this.hits + this.misses;
    return {
      entries: active,
      max_entries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      hit_rate: total > 0 ? Number(((this.hits / total) * 100).toFixed(1)) : 0
    };
  }
}

module.exports = new TTLCache();
