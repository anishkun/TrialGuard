import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  bindingHash,
  decryptField,
  encryptField,
  generateApiKey,
  hashApiKey,
  LocalKeyProvider,
  newId,
  parseApiKey,
  signClientToken,
  verifyClientToken,
  type ClientTokenPayload,
} from '../src/index.ts';

const secret = randomBytes(32);
const payload: ClientTokenPayload = {
  tid: 'ct_01J7Q4M2X8ABCDEF',
  ten: 'ten_8f3k2',
  iat: 1_757_845_325,
  exp: 1_757_846_225,
  iph: 'aaaa',
  uah: 'bbbb',
};

describe('client token', () => {
  it('round-trips and stays compact', () => {
    const token = signClientToken(payload, secret);
    expect(token.startsWith('tgct_v1.')).toBe(true);
    expect(token.length).toBeLessThan(300);
    expect(verifyClientToken(token, secret, 'ten_8f3k2')).toEqual({ ok: true, payload });
  });

  it('rejects a forged signature', () => {
    const token = signClientToken(payload, randomBytes(32));
    expect(verifyClientToken(token, secret, 'ten_8f3k2')).toEqual({ ok: false, error: 'bad_signature' });
  });

  it('rejects a tampered payload', () => {
    const [prefix, , sig] = signClientToken(payload, secret).split('.');
    const body = Buffer.from(JSON.stringify({ ...payload, exp: payload.exp + 3600 })).toString('base64url');
    expect(verifyClientToken(`${prefix}.${body}.${sig}`, secret, 'ten_8f3k2').ok).toBe(false);
  });

  it("rejects tenant A's token presented by tenant B", () => {
    const token = signClientToken(payload, secret);
    expect(verifyClientToken(token, secret, 'ten_other')).toEqual({ ok: false, error: 'wrong_tenant' });
  });

  it.each(['', 'tgct_v2.a.b', 'tgct_v1.onlytwo', 'garbage'])('rejects malformed %j', (t) => {
    expect(verifyClientToken(t, secret, 'ten_8f3k2')).toEqual({ ok: false, error: 'malformed' });
  });

  it('binding hashes are deterministic per salt and label', () => {
    const salt = randomBytes(32);
    expect(bindingHash(salt, 'ip_prefix', '203.0.113.0/24')).toBe(bindingHash(salt, 'ip_prefix', '203.0.113.0/24'));
    expect(bindingHash(salt, 'ip_prefix', 'x')).not.toBe(bindingHash(salt, 'ua', 'x'));
    expect(bindingHash(salt, 'ua', 'x')).toHaveLength(22);
  });
});

describe('API keys', () => {
  it('generates prefixed keys that parse back', () => {
    const k = generateApiKey('secret', 'live');
    expect(k.key).toMatch(/^tg_sk_live_[A-Za-z0-9]{32}$/);
    expect(parseApiKey(k.key)).toEqual({ kind: 'secret', mode: 'live' });
    expect(k.sha256).toBe(hashApiKey(k.key));
    expect(parseApiKey(generateApiKey('publishable', 'test').key)).toEqual({ kind: 'publishable', mode: 'test' });
  });

  it('rejects anything else', () => {
    expect(parseApiKey('tg_sk_prod_abc')).toBeNull();
    expect(parseApiKey('sk_live_' + 'a'.repeat(32))).toBeNull();
  });
});

describe('envelope encryption', () => {
  it('round-trips a field through a wrapped data key', async () => {
    const kms = new LocalKeyProvider(randomBytes(32));
    const { plaintext, wrapped } = await kms.generateDataKey();
    const blob = encryptField('alice@example.com', plaintext, 'ten_1:email');
    const dek = await kms.unwrapDataKey(wrapped);
    expect(decryptField(blob, dek, 'ten_1:email')).toBe('alice@example.com');
  });

  it('fails on tampering or a different AAD (a ciphertext cannot be moved between rows)', () => {
    const dek = randomBytes(32);
    const blob = encryptField('203.0.113.42', dek, 'sg_1:ip');
    expect(() => decryptField(blob, dek, 'sg_2:ip')).toThrow();
    blob[blob.length - 1]! ^= 1;
    expect(() => decryptField(blob, dek, 'sg_1:ip')).toThrow();
  });
});

describe('ids', () => {
  it('are prefixed and sort by creation order', () => {
    const ids = Array.from({ length: 50 }, () => newId('sg'));
    expect(ids[0]).toMatch(/^sg_[0-9A-Z]{26}$/);
    expect([...ids].sort()).toEqual(ids);
  });
});

describe('AwsKmsKeyProvider', () => {
  it('wraps and unwraps through KMS with an encryption context', async () => {
    const { AwsKmsKeyProvider } = await import('../src/aws-kms.ts');
    const plaintext = randomBytes(32);
    const sent: { name: string; input: Record<string, unknown> }[] = [];
    const client = {
      send: async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
        sent.push({ name: cmd.constructor.name, input: cmd.input });
        return cmd.constructor.name === 'GenerateDataKeyCommand'
          ? { Plaintext: plaintext, CiphertextBlob: Buffer.from('wrapped!') }
          : { Plaintext: plaintext };
      },
    };
    const kms = new AwsKmsKeyProvider('alias/trialguard', client as never);
    const { wrapped } = await kms.generateDataKey();
    expect(await kms.unwrapDataKey(wrapped)).toEqual(plaintext);
    expect(sent.map((s) => s.name)).toEqual(['GenerateDataKeyCommand', 'DecryptCommand']);
    for (const s of sent) expect(s.input).toMatchObject({ KeyId: 'alias/trialguard', EncryptionContext: { purpose: 'trialguard-tenant-key' } });
  });
});
