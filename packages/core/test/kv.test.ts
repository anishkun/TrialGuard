import { describe, expect, it } from 'vitest';
import { ValkeyKv } from '../src/kv.ts';

// Real Valkey: CI's service container, or VALKEY_URL locally.
describe.runIf(!!process.env.VALKEY_URL)('ValkeyKv', () => {
  it('closes cleanly before its connection is up (a short CLI job)', async () => {
    const kv = new ValkeyKv(process.env.VALKEY_URL!);
    await expect(kv.close()).resolves.toBeUndefined();
  });

  it('closes cleanly once connected', async () => {
    const kv = new ValkeyKv(process.env.VALKEY_URL!);
    if (kv.redis.status !== 'ready') await new Promise((r) => kv.redis.once('ready', r));
    expect(await kv.ping()).toBe(true);
    await expect(kv.close()).resolves.toBeUndefined();
  });
});
