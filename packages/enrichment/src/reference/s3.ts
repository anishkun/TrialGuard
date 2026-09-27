import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { readManifest, type Manifest } from './refresh.ts';
import { DATASETS, MMDB_FILE } from './sources.ts';

/**
 * Reference data distribution (docs/15-architecture.md §15.2): the worker refreshes lists and
 * publishes them to S3; every API task syncs them into its local directory and hot-reloads.
 * The manifest is written last on upload and read first on sync, so a reader never pairs a new
 * manifest with half-uploaded files.
 */
type S3 = Pick<S3Client, 'send'>;

const FILES = [...Object.values(DATASETS).map((d) => d.file), MMDB_FILE];

export async function uploadReferenceData(dir: string, bucket: string, prefix = 'reference/', client: S3 = new S3Client({})): Promise<string[]> {
  const uploaded: string[] = [];
  for (const file of FILES) {
    const body = await readFile(join(dir, file)).catch(() => null);
    if (!body) continue;
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: `${prefix}${file}`, Body: body }));
    uploaded.push(file);
  }
  const manifest = await readFile(join(dir, 'manifest.json'));
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: `${prefix}manifest.json`, Body: manifest, ContentType: 'application/json' }));
  return uploaded;
}

/** Download files whose manifest entry changed. Returns the files that were updated. */
export async function syncReferenceFromS3(dir: string, bucket: string, prefix = 'reference/', client: S3 = new S3Client({})): Promise<string[]> {
  const remoteText = await getText(client, bucket, `${prefix}manifest.json`);
  if (!remoteText) return [];
  const remote = JSON.parse(remoteText) as Manifest;
  const local = await readManifest(dir);
  await mkdir(dir, { recursive: true });
  const changed = FILES.filter((f) => remote[f] && remote[f]!.updatedAt !== local[f]?.updatedAt);
  for (const file of changed) {
    const body = await getBytes(client, bucket, `${prefix}${file}`);
    if (!body) continue;
    const tmp = join(dir, `${file}.${process.pid}.tmp`);
    await writeFile(tmp, body);
    await rename(tmp, join(dir, file));
  }
  if (changed.length) await writeFile(join(dir, 'manifest.json'), remoteText);
  return changed;
}

async function getBytes(client: S3, bucket: string, key: string): Promise<Uint8Array | null> {
  try {
    const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return out.Body ? await out.Body.transformToByteArray() : null;
  } catch (err) {
    if ((err as { name?: string }).name === 'NoSuchKey') return null;
    throw err;
  }
}

async function getText(client: S3, bucket: string, key: string): Promise<string | null> {
  const bytes = await getBytes(client, bucket, key);
  return bytes ? Buffer.from(bytes).toString('utf8') : null;
}
