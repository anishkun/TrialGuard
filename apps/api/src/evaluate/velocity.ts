import { bindingHash } from '@trialguard/crypto';
import type { Kv } from '@trialguard/core';

/**
 * Account-farming counters (docs/09-data-sources.md §9.7a): fixed windows keyed on
 * `{tenant, kind, keyed-hash, window}`, incremented after a persisted evaluation, read during
 * enrichment. Values are hashed with the tenant salt, so Valkey never holds a raw IP or domain.
 */
export interface VelocityInputs {
  deviceId: string | null;
  fingerprint: string | null;
  ip: string | null;
  subnet: string | null;
  emailDomain: string | null;
  /** Allow-listed IPs are never counted. */
  ipAllowlisted: boolean;
}

export interface VelocityCounts {
  device24h: number | null;
  ip1h: number | null;
  subnet24h: number | null;
  emailDomain1h: number | null;
  /** Raw per-identifier counts, for the response `signals.velocity`. */
  deviceIdCount: number | null;
  fingerprintCount: number | null;
}

const H = 3600;
const D = 24 * H;

interface Counter {
  name: 'device' | 'fingerprint' | 'ip' | 'subnet' | 'domain';
  key: string;
  ttl: number;
}

export function counters(tenantId: string, salt: Buffer, v: VelocityInputs): Counter[] {
  const out: Counter[] = [];
  const add = (name: Counter['name'], value: string | null, ttl: number) => {
    if (value) out.push({ name, key: `v:${tenantId}:${name}:${bindingHash(salt, `velocity:${name}`, value)}:${ttl}`, ttl });
  };
  add('device', v.deviceId, D);
  add('fingerprint', v.fingerprint, D);
  if (!v.ipAllowlisted) {
    add('ip', v.ip, H);
    add('subnet', v.subnet, D);
  }
  add('domain', v.emailDomain, H);
  return out;
}

/** Counts *including* this signup. Unavailable store → all `null` (rules do not fire). */
export async function readVelocity(kv: Kv, list: Counter[]): Promise<VelocityCounts> {
  const unknown = { device24h: null, ip1h: null, subnet24h: null, emailDomain1h: null, deviceIdCount: null, fingerprintCount: null };
  let values: (string | null)[];
  try {
    values = await kv.mget(list.map((c) => c.key));
  } catch {
    return unknown;
  }
  const count = (name: Counter['name']) => {
    const i = list.findIndex((c) => c.name === name);
    return i < 0 ? null : Number(values[i] ?? 0) + 1;
  };
  const device = count('device');
  const fingerprint = count('fingerprint');
  return {
    device24h: device === null && fingerprint === null ? null : Math.max(device ?? 0, fingerprint ?? 0),
    ip1h: count('ip'),
    subnet24h: count('subnet'),
    emailDomain1h: count('domain'),
    deviceIdCount: device,
    fingerprintCount: fingerprint,
  };
}

export async function incrementVelocity(kv: Kv, list: Counter[]): Promise<void> {
  await kv.incrAll(list.map((c) => ({ key: c.key, ttlSeconds: c.ttl })));
}
