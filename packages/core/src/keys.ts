import { LocalKeyProvider, type KeyProvider } from '@trialguard/crypto';

/**
 * The key-encryption key, chosen the same way by the API, worker and dashboard:
 * `TG_KMS_KEY_ID` (production: AWS KMS) or `TG_MASTER_KEY` (base64 32 bytes: dev, self-hosting).
 * Returns null when neither is set, so each app can decide what that means (dev: generate one).
 */
export async function keyProviderFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<KeyProvider | null> {
  if (env.TG_KMS_KEY_ID) {
    const { AwsKmsKeyProvider } = await import('@trialguard/crypto/aws-kms');
    return new AwsKmsKeyProvider(env.TG_KMS_KEY_ID);
  }
  if (env.TG_MASTER_KEY) {
    const key = Buffer.from(env.TG_MASTER_KEY, 'base64');
    if (key.length !== 32) throw new Error('TG_MASTER_KEY must be 32 bytes, base64-encoded');
    return new LocalKeyProvider(key);
  }
  return null;
}
