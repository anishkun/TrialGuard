import { monotonicFactory } from 'ulid';

const ulid = monotonicFactory();

/**
 * Prefixed, time-ordered ids (`sg_01J7Q4M2X8…`). ULIDs sort by creation time, which keeps
 * B-tree inserts append-only and makes future time partitioning straightforward.
 */
export type IdPrefix = 'sg' | 'ct' | 'ten' | 'org' | 'key' | 'fb' | 'se' | 'req';

export function newId(prefix: IdPrefix): string {
  return `${prefix}_${ulid()}`;
}
