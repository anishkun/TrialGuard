import { Redis } from 'ioredis';
import type { Cache } from '@trialguard/enrichment';
import { instruments } from '@trialguard/telemetry';

/**
 * The small slice of Valkey the API needs: pending client tokens, replay markers, velocity
 * counters and enrichment caches. Everything here is derived or short-lived — losing it loses
 * no customer data (docs/15-architecture.md §15.7).
 */
export interface Kv {
  get(key: string): Promise<string | null>;
  mget(keys: string[]): Promise<(string | null)[]>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  /** Atomic set-if-absent. `true` if this call set the key. */
  setNx(key: string, value: string, ttlSeconds: number): Promise<boolean>;
  /** INCR each key; start the TTL on first increment only (fixed windows). */
  incrAll(entries: ReadonlyArray<{ key: string; ttlSeconds: number }>): Promise<void>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

export class ValkeyKv implements Kv {
  private readonly client: Redis;

  constructor(url: string) {
    this.client = new Redis(url, { maxRetriesPerRequest: 1, enableOfflineQueue: false, lazyConnect: false });
  }

  /** The underlying connection, for libraries that take an ioredis client (API rate limits). */
  get redis(): Redis {
    return this.client;
  }

  get(key: string) {
    return this.client.get(key);
  }
  mget(keys: string[]) {
    return keys.length ? this.client.mget(keys) : Promise.resolve([]);
  }
  async set(key: string, value: string, ttlSeconds: number) {
    await this.client.set(key, value, 'EX', ttlSeconds);
  }
  async setNx(key: string, value: string, ttlSeconds: number) {
    return (await this.client.set(key, value, 'EX', ttlSeconds, 'NX')) === 'OK';
  }
  async incrAll(entries: ReadonlyArray<{ key: string; ttlSeconds: number }>) {
    if (!entries.length) return;
    const p = this.client.pipeline();
    for (const e of entries) {
      p.incr(e.key);
      p.call('EXPIRE', e.key, String(e.ttlSeconds), 'NX');
    }
    await p.exec();
  }
  async ping() {
    try {
      return (await this.client.ping()) === 'PONG';
    } catch {
      return false;
    }
  }
  async close() {
    // QUIT needs a live connection (the offline queue is off): a short CLI job can finish first.
    if (this.client.status === 'ready') await this.client.quit();
    else this.client.disconnect();
  }
}

/** In-process implementation for tests and Docker-free development. Single instance only. */
export class MemoryKv implements Kv {
  private readonly data = new Map<string, { value: string; expiresAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  private live(key: string) {
    const e = this.data.get(key);
    if (e && e.expiresAt <= this.now()) {
      this.data.delete(key);
      return undefined;
    }
    return e;
  }

  async get(key: string) {
    return this.live(key)?.value ?? null;
  }
  async mget(keys: string[]) {
    return keys.map((k) => this.live(k)?.value ?? null);
  }
  async set(key: string, value: string, ttlSeconds: number) {
    this.data.set(key, { value, expiresAt: this.now() + ttlSeconds * 1000 });
  }
  async setNx(key: string, value: string, ttlSeconds: number) {
    if (this.live(key)) return false;
    await this.set(key, value, ttlSeconds);
    return true;
  }
  async incrAll(entries: ReadonlyArray<{ key: string; ttlSeconds: number }>) {
    for (const { key, ttlSeconds } of entries) {
      const e = this.live(key);
      if (e) e.value = String(Number(e.value) + 1);
      else await this.set(key, '1', ttlSeconds);
    }
  }
  async ping() {
    return true;
  }
  async close() {}
}

/** Enrichment's cache contract over the KV store, JSON-encoded. */
export class KvCache implements Cache {
  constructor(private readonly kv: Kv) {}

  async get<T>(key: string): Promise<T | undefined> {
    try {
      const v = await this.kv.get(`c:${key}`);
      instruments().cacheLookups.add(1, { cache: key.slice(0, key.indexOf(':')), result: v === null ? 'miss' : 'hit' });
      return v === null ? undefined : (JSON.parse(v) as T);
    } catch {
      return undefined;
    }
  }
  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    try {
      await this.kv.set(`c:${key}`, JSON.stringify(value), ttlSeconds);
    } catch {
      // A cache write failure must never fail an evaluation.
    }
  }
}
