import { describe, expect, it } from 'vitest';
import { CidrSet, hashIdentifier, identifiersFor, normaliseEmail, normalisePhone, parseIp } from '../src/index.ts';

describe('normaliseEmail', () => {
  it.each([
    ['Alice+trial2@GMail.com', 'alice@gmail.com'],
    [' a.l.i.c.e@googlemail.com ', 'alice@gmail.com'],
    ['bob+x@outlook.com', 'bob@outlook.com'],
    ['bob.smith@outlook.com', 'bob.smith@outlook.com'], // Outlook keeps dots
    ['sam+1@pm.me', 'sam@protonmail.com'],
    ['sam@proton.me', 'sam@protonmail.com'],
    ['kim@me.com', 'kim@icloud.com'],
    ['carol+sales@acme-corp.com', 'carol+sales@acme-corp.com'], // unknown provider: untouched
  ])('%s → %s', (raw, expected) => {
    expect(normaliseEmail(raw)?.normalized).toBe(expected);
  });

  it('flags plus-addressing on the raw address', () => {
    expect(normaliseEmail('alice+trial2@gmail.com')?.plusAlias).toBe(true);
    expect(normaliseEmail('alice@gmail.com')?.plusAlias).toBe(false);
  });

  it('gives numbered variants the same sequence key (S13)', () => {
    const a = normaliseEmail('john.doe1@gmail.com')!;
    const b = normaliseEmail('john.doe2@gmail.com')!;
    const plain = normaliseEmail('johndoe@gmail.com')!;
    expect(a.sequenceKey).toBe('johndoe@gmail.com');
    expect(b.sequenceKey).toBe(a.sequenceKey);
    expect(plain.sequenceKey).toBe(a.sequenceKey);
    expect(b.hasSequenceSuffix).toBe(true);
    expect(plain.hasSequenceSuffix).toBe(false);
    // Sequence keys are scoped to the domain.
    expect(normaliseEmail('john.doe2@outlook.com')!.sequenceKey).not.toBe(a.sequenceKey);
  });

  it.each(['', 'no-at-sign', '@gmail.com', 'alice@', 'alice@localhost', 'a b@gmail.com', '+tag@gmail.com'])(
    'rejects %j',
    (raw) => {
      expect(normaliseEmail(raw)).toBeNull();
    },
  );
});

describe('normalisePhone', () => {
  it('normalises common formats to E.164', () => {
    expect(normalisePhone('+1 (415) 555-2671')).toBe('+14155552671');
    expect(normalisePhone('0044 20 7946 0958')).toBe('+442079460958');
  });
  it('rejects invalid numbers', () => {
    expect(normalisePhone('12345')).toBeNull();
  });
});

describe('parseIp', () => {
  it('derives the /24 for IPv4', () => {
    expect(parseIp('203.0.113.42')).toEqual({ address: '203.0.113.42', version: 4, prefix: '203.0.113.0/24' });
  });
  it('derives the /48 for IPv6', () => {
    expect(parseIp('2001:db8:abcd:12::1')?.prefix).toBe('2001:db8:abcd:0:0:0:0:0/48');
  });
  it('unwraps IPv4-mapped IPv6', () => {
    expect(parseIp('::ffff:198.51.100.7')?.address).toBe('198.51.100.7');
  });
  it('rejects garbage', () => {
    expect(parseIp('999.1.1.1')).toBeNull();
    expect(parseIp('not-an-ip')).toBeNull();
  });
});

describe('CidrSet', () => {
  const set = new CidrSet(['10.0.0.0/8', '203.0.113.7', '2001:db8::/32']);
  it('matches ranges and single addresses across families', () => {
    expect(set.has('10.20.30.40')).toBe(true);
    expect(set.has('203.0.113.7')).toBe(true);
    expect(set.has('203.0.113.8')).toBe(false);
    expect(set.has('2001:db8::5')).toBe(true);
    expect(set.has('::ffff:10.1.1.1')).toBe(true);
  });
});

describe('identifier hashing', () => {
  const saltA = Buffer.alloc(32, 1);
  const saltB = Buffer.alloc(32, 2);

  it('differs per tenant for the same value — no cross-tenant joins', () => {
    expect(hashIdentifier(saltA, 'device_id', 'x').equals(hashIdentifier(saltB, 'device_id', 'x'))).toBe(false);
  });

  it('separates kinds, but primary and recovery email share a namespace', () => {
    expect(hashIdentifier(saltA, 'device_id', 'x').equals(hashIdentifier(saltA, 'fingerprint', 'x'))).toBe(false);
    expect(hashIdentifier(saltA, 'email_normalized', 'a@b.co').equals(hashIdentifier(saltA, 'recovery_email', 'a@b.co'))).toBe(
      true,
    );
  });

  it('builds the identifier set for a signup, skipping absent values', () => {
    const ids = identifiersFor(saltA, {
      email: normaliseEmail('alice+2@gmail.com'),
      deviceId: 'd1',
      secondaryDeviceId: 'd2',
      ip: '203.0.113.42',
      userAgent: 'UA',
    });
    expect(ids.map((i) => i.kind)).toEqual(['email_normalized', 'email_sequence', 'device_id', 'device_id', 'ip_ua']);
    expect(ids.every((i) => i.hash.length === 32)).toBe(true);
  });
});
