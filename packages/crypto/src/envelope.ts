import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Envelope encryption for PII at rest (NFR-3.4). Each tenant has a data key (DEK); the DEK is
 * stored only wrapped by a key-encryption key held in a KMS. Fields are AES-256-GCM:
 *
 *   [version 0x01][iv 12][tag 16][ciphertext]
 */

/** Wraps and unwraps data keys. Production: AWS KMS. Dev/test: {@link LocalKeyProvider}. */
export interface KeyProvider {
  generateDataKey(): Promise<{ plaintext: Buffer; wrapped: Buffer }>;
  unwrapDataKey(wrapped: Buffer): Promise<Buffer>;
}

const VERSION = 0x01;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export function encryptField(plaintext: string, dek: Buffer, aad?: string): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', dek, iv);
  if (aad) cipher.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.of(VERSION), iv, cipher.getAuthTag(), ct]);
}

/** Throws if the ciphertext was tampered with, the key is wrong, or the AAD differs. */
export function decryptField(blob: Buffer, dek: Buffer, aad?: string): string {
  if (blob[0] !== VERSION) throw new Error('unsupported ciphertext version');
  const iv = blob.subarray(1, 1 + IV_BYTES);
  const tag = blob.subarray(1 + IV_BYTES, 1 + IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', dek, iv);
  if (aad) decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(blob.subarray(1 + IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
}

/**
 * Wraps data keys with a local 32-byte master key. For development and tests only — in
 * production the master key must never leave the KMS.
 */
export class LocalKeyProvider implements KeyProvider {
  constructor(private readonly masterKey: Buffer) {
    if (masterKey.length !== 32) throw new Error('LocalKeyProvider needs a 32-byte master key');
  }

  async generateDataKey(): Promise<{ plaintext: Buffer; wrapped: Buffer }> {
    const plaintext = randomBytes(32);
    return { plaintext, wrapped: encryptField(plaintext.toString('base64'), this.masterKey, 'dek') };
  }

  async unwrapDataKey(wrapped: Buffer): Promise<Buffer> {
    return Buffer.from(decryptField(wrapped, this.masterKey, 'dek'), 'base64');
  }
}
