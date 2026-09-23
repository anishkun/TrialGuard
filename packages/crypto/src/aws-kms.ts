import { DecryptCommand, GenerateDataKeyCommand, KMSClient } from '@aws-sdk/client-kms';
import type { KeyProvider } from './envelope.ts';

/**
 * Production key provider (docs/15-architecture.md §15.10): data keys are generated and unwrapped
 * by AWS KMS; the key-encryption key never leaves KMS. Every call carries an encryption context,
 * so a wrapped key copied out of our database is useless even to someone who can call KMS with a
 * different context, and every unwrap is attributable in CloudTrail.
 */
export class AwsKmsKeyProvider implements KeyProvider {
  private readonly context = { purpose: 'trialguard-tenant-key' };

  constructor(
    private readonly keyId: string,
    private readonly client: Pick<KMSClient, 'send'> = new KMSClient({}),
  ) {}

  async generateDataKey(): Promise<{ plaintext: Buffer; wrapped: Buffer }> {
    const out = await this.client.send(
      new GenerateDataKeyCommand({ KeyId: this.keyId, KeySpec: 'AES_256', EncryptionContext: this.context }),
    );
    if (!out.Plaintext || !out.CiphertextBlob) throw new Error('KMS GenerateDataKey returned no key');
    return { plaintext: Buffer.from(out.Plaintext), wrapped: Buffer.from(out.CiphertextBlob) };
  }

  async unwrapDataKey(wrapped: Buffer): Promise<Buffer> {
    const out = await this.client.send(new DecryptCommand({ CiphertextBlob: wrapped, KeyId: this.keyId, EncryptionContext: this.context }));
    if (!out.Plaintext) throw new Error('KMS Decrypt returned no plaintext');
    return Buffer.from(out.Plaintext);
  }
}
