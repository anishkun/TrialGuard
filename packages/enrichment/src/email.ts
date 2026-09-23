import { resolveMx } from 'node:dns/promises';
import { withTimeout, type Cache } from './util.ts';

export interface EmailDomainClass {
  disposable: boolean;
  freeProvider: boolean;
}

/**
 * Classifies a (canonical) email domain against in-memory lists (docs/09-data-sources.md §9.2–9.3).
 * Subdomains of a listed disposable domain count as disposable (`x.mailinator.com`).
 */
export class EmailClassifier {
  constructor(
    private readonly disposable: ReadonlySet<string>,
    private readonly free: ReadonlySet<string>,
    /** Upstream false positives that must never be treated as disposable. */
    private readonly disposableAllowlist: ReadonlySet<string> = new Set(),
  ) {}

  classify(domain: string): EmailDomainClass {
    const d = domain.toLowerCase();
    if (this.free.has(d)) return { disposable: false, freeProvider: true };
    if (this.disposableAllowlist.has(d)) return { disposable: false, freeProvider: false };
    return { disposable: this.isDisposable(d), freeProvider: false };
  }

  private isDisposable(domain: string): boolean {
    for (let d = domain; d.includes('.'); d = d.slice(d.indexOf('.') + 1)) {
      if (this.disposable.has(d)) return true;
    }
    return false;
  }
}

export interface MxResolver {
  /** `true` / `false`, or `null` when the lookup failed or timed out (rule does not fire). */
  hasMx(domain: string): Promise<boolean | null>;
}

const NO_RECORDS = new Set(['ENODATA', 'ENOTFOUND', 'NXDOMAIN']);

/** DNS MX check with a hard timeout and a 7-day cache, positive and negative (§9.5). */
export class DnsMxResolver implements MxResolver {
  constructor(
    private readonly cache: Cache,
    private readonly timeoutMs = 100,
    private readonly lookup: (domain: string) => Promise<unknown[]> = resolveMx,
  ) {}

  async hasMx(domain: string): Promise<boolean | null> {
    const key = `mx:${domain}`;
    const cached = await this.cache.get<boolean>(key);
    if (cached !== undefined) return cached;

    const result = await withTimeout(
      this.lookup(domain).then(
        (records) => records.length > 0,
        (err: NodeJS.ErrnoException) => (NO_RECORDS.has(err.code ?? '') ? false : Promise.reject(err)),
      ),
      this.timeoutMs,
    );
    if (result !== null) await this.cache.set(key, result, 7 * 24 * 3600);
    return result;
  }
}
