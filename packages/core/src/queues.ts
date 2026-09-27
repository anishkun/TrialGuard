import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

/**
 * Background work (docs/15-architecture.md §15.10), shared by the API (producer) and the worker
 * (consumer) so names and payloads cannot drift.
 */
export const QUEUES = {
  /** Scheduled upkeep: reference-list refresh, retention purge. */
  maintenance: 'tg-maintenance',
  /** Domain-age lookups on RDAP cache misses (§9.4). */
  rdap: 'tg-rdap',
} as const;

export type MaintenanceJob =
  | { name: 'refresh-reference'; data: { datasets?: string[]; mmdb?: boolean } }
  | { name: 'purge-raw'; data: { batch?: number } }
  | { name: 'report-usage'; data: Record<string, never> };

export interface RdapJob {
  domain: string;
}

/** BullMQ needs `maxRetriesPerRequest: null` on worker connections (blocking commands). */
export function queueConnection(url: string): Redis {
  return new Redis(url, { maxRetriesPerRequest: null });
}

/** The API's RDAP miss handler: enqueue once per domain (the job id dedupes concurrent misses). */
export function rdapScheduler(queue: Queue<RdapJob>): (registrable: string) => void {
  return (domain) => {
    void queue
      .add('lookup', { domain }, { jobId: `rdap-${domain}`, removeOnComplete: true, removeOnFail: 1000, attempts: 3, backoff: { type: 'exponential', delay: 60_000 } })
      .catch(() => {});
  };
}
