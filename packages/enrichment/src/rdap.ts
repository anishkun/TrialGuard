import { getDomain } from 'tldts';
import type { Cache } from './util.ts';

/**
 * Domain age via RDAP (docs/09-data-sources.md §9.4): free, JSON, per-TLD servers found through
 * the IANA bootstrap file. **Asynchronous by design**: the evaluate path only reads the cache
 * ({@link RdapClient.cachedAgeDays}); a miss schedules a background lookup, so the first signup
 * from a never-seen domain goes without the age signal and the second one gets it.
 */
const BOOTSTRAP_URL = 'https://data.iana.org/rdap/dns.json';
const POSITIVE_TTL = 30 * 24 * 3600;
const NEGATIVE_TTL = 24 * 3600;

interface CachedAge {
  /** ISO registration date, or null when the registry has no answer. */
  registered: string | null;
}

export interface RdapOptions {
  cache: Cache;
  fetch?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  /** Background lookups in flight at once (registries rate-limit aggressively). */
  concurrency?: number;
  /**
   * Hand cache misses to someone else instead of looking them up in this process — the API
   * passes a function that enqueues a job for the worker. Default: in-process queue.
   */
  schedule?: (registrable: string) => void;
}

export class RdapClient {
  private bootstrap: { at: number; servers: Map<string, string> } | null = null;
  private readonly inFlight = new Set<string>();
  private readonly queue: string[] = [];
  private active = 0;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => Date;

  constructor(private readonly opts: RdapOptions) {
    this.fetchFn = opts.fetch ?? fetch;
    this.now = opts.now ?? (() => new Date());
  }

  /** The registrable domain RDAP knows about: `mail.acme.co.uk` → `acme.co.uk`. */
  static registrable(domain: string): string | null {
    return getDomain(domain, { allowPrivateDomains: false });
  }

  /**
   * Cache-only read for the hot path. `undefined` = not looked up yet (a lookup is scheduled);
   * `null` = registry had no answer. Never waits on the network.
   */
  async cachedAgeDays(domain: string): Promise<number | null | undefined> {
    const reg = RdapClient.registrable(domain);
    if (!reg) return null;
    const hit = await this.opts.cache.get<CachedAge>(`rdap:${reg}`);
    if (hit === undefined) {
      if (this.opts.schedule) {
        try {
          this.opts.schedule(reg);
        } catch {
          // Scheduling is best-effort; the next signup from this domain tries again.
        }
      } else this.schedule(reg);
      return undefined;
    }
    if (!hit.registered) return null;
    return Math.floor((this.now().getTime() - Date.parse(hit.registered)) / 864e5);
  }

  /** Look up now (worker / tests). Caches the result either way. */
  async lookup(registrable: string): Promise<Date | null> {
    let registered: string | null = null;
    let ttl = NEGATIVE_TTL;
    try {
      const base = await this.serverFor(registrable);
      if (base) {
        const res = await this.fetchFn(`${base.replace(/\/?$/, '/')}domain/${encodeURIComponent(registrable)}`, {
          headers: { accept: 'application/rdap+json' },
          signal: AbortSignal.timeout(this.opts.timeoutMs ?? 5000),
        });
        if (res.ok) {
          const body = (await res.json()) as { events?: { eventAction?: string; eventDate?: string }[] };
          const event = body.events?.find((e) => e.eventAction === 'registration' && e.eventDate);
          if (event && !Number.isNaN(Date.parse(event.eventDate!))) {
            registered = new Date(event.eventDate!).toISOString();
            ttl = POSITIVE_TTL;
          }
        }
      }
    } catch {
      // Registry slow or down: negative-cache briefly and move on (NFR-1.2).
    }
    await this.opts.cache.set<CachedAge>(`rdap:${registrable}`, { registered }, ttl);
    return registered ? new Date(registered) : null;
  }

  /** Resolves once every scheduled lookup has finished (tests, graceful shutdown). */
  async drain(): Promise<void> {
    while (this.active > 0 || this.queue.length > 0) await new Promise((r) => setTimeout(r, 5));
  }

  private schedule(registrable: string): void {
    if (this.inFlight.has(registrable)) return;
    this.inFlight.add(registrable);
    this.queue.push(registrable);
    this.pump();
  }

  private pump(): void {
    while (this.active < (this.opts.concurrency ?? 4) && this.queue.length > 0) {
      const next = this.queue.shift()!;
      this.active++;
      void this.lookup(next).finally(() => {
        this.active--;
        this.inFlight.delete(next);
        this.pump();
      });
    }
  }

  private async serverFor(registrable: string): Promise<string | null> {
    if (!this.bootstrap || this.now().getTime() - this.bootstrap.at > 24 * 3600 * 1000) {
      const res = await this.fetchFn(BOOTSTRAP_URL, { signal: AbortSignal.timeout(this.opts.timeoutMs ?? 5000) });
      if (!res.ok) throw new Error(`rdap bootstrap: HTTP ${res.status}`);
      const body = (await res.json()) as { services: [string[], string[]][] };
      const servers = new Map<string, string>();
      for (const [tlds, urls] of body.services) {
        const url = urls.find((u) => u.startsWith('https://')) ?? urls[0];
        if (url) for (const tld of tlds) servers.set(tld.toLowerCase(), url);
      }
      this.bootstrap = { at: this.now().getTime(), servers };
    }
    const tld = registrable.slice(registrable.lastIndexOf('.') + 1);
    return this.bootstrap.servers.get(tld) ?? null;
  }
}
