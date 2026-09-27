/**
 * TrialGuard worker (docs/15-architecture.md §15.10): BullMQ on Valkey.
 *
 *   tg-maintenance  scheduled: Tor list hourly, other lists + ASN db daily, retention purge
 *                   every 15 minutes, usage to Stripe hourly. Schedules are upserted on start,
 *                   so deploys converge.
 *   tg-rdap         on demand: the API enqueues a domain on an RDAP cache miss (§9.4).
 *
 * Runs as many replicas as needed: BullMQ hands each job to exactly one worker.
 */
import { Queue, Worker, type Job } from 'bullmq';
import pino from 'pino';
import { QUEUES, queueConnection, type MaintenanceJob, type RdapJob } from '@trialguard/core';
import { instruments, reportError, startTelemetry } from '@trialguard/telemetry';
import { loadConfig, SCHEDULES } from './config.ts';
import { purgeRaw, rdapLookup, refreshReference, reportUsage } from './jobs/index.ts';
import { createRuntime } from './runtime.ts';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL, base: { service: 'worker' } });
const telemetry = await startTelemetry({ service: 'worker' });
if (!config.VALKEY_URL) {
  log.fatal({}, 'VALKEY_URL is required to run the queue worker (use `pnpm job <name>` to run a single job without it)');
  process.exit(2);
}

const runtime = createRuntime(config, log);
const connection = queueConnection(config.VALKEY_URL);

// Untyped on purpose: BullMQ types scheduler ids with the job-name type, but ours differ.
const maintenance = new Queue(QUEUES.maintenance, { connection });
for (const s of SCHEDULES) {
  await maintenance.upsertJobScheduler(s.id, { every: s.everyMs }, {
    name: s.job.name,
    data: s.job.data,
    opts: { attempts: 3, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: 100, removeOnFail: 500 },
  });
}

const workers = [
  new Worker<MaintenanceJob['data'], unknown, MaintenanceJob['name']>(
    QUEUES.maintenance,
    async (job: Job<MaintenanceJob['data'], unknown, MaintenanceJob['name']>) => {
      switch (job.name) {
        case 'refresh-reference':
          return refreshReference(runtime.refresh, job.data as { datasets?: string[]; mmdb?: boolean });
        case 'purge-raw':
          return purgeRaw(runtime.db(), { batch: (job.data as { batch?: number }).batch, log });
        case 'report-usage':
          return reportUsage(runtime.db(), runtime.meter, { log });
        default:
          throw new Error(`unknown maintenance job ${String(job.name)}`);
      }
    },
    // One maintenance job at a time: they are heavy and none is latency-sensitive.
    { connection: queueConnection(config.VALKEY_URL), concurrency: 1 },
  ),
  new Worker<RdapJob>(QUEUES.rdap, async (job) => rdapLookup(runtime.rdap, job.data.domain), {
    connection: queueConnection(config.VALKEY_URL),
    concurrency: config.RDAP_CONCURRENCY,
    // Registries rate-limit aggressively; stay well under typical limits.
    limiter: { max: 10, duration: 1000 },
  }),
];

for (const w of workers) {
  w.on('completed', (job) => {
    instruments().jobs.add(1, { queue: w.name, job: job.name, outcome: 'completed' });
    if (job.processedOn && job.finishedOn) instruments().jobDuration.record(job.finishedOn - job.processedOn, { queue: w.name, job: job.name });
  });
  w.on('failed', (job, err) => {
    log.warn({ queue: w.name, job: job?.name, id: job?.id, attempts: job?.attemptsMade, err: err.message }, 'job failed');
    instruments().jobs.add(1, { queue: w.name, job: job?.name ?? 'unknown', outcome: 'failed' });
    // Report once retries are exhausted; a transient upstream failure that a retry fixes is noise.
    if (!job || job.attemptsMade >= (job.opts.attempts ?? 1)) reportError(err, { queue: w.name, job: job?.name ?? 'unknown' });
  });
  w.on('error', (err) => log.error({ queue: w.name, err: err.message }, 'worker error'));
}
log.info({ schedules: SCHEDULES.map((s) => s.id) }, 'worker started');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    log.info({ signal }, 'draining');
    await Promise.all(workers.map((w) => w.close()));
    await maintenance.close();
    await connection.quit();
    await runtime.close();
    await telemetry.shutdown();
    process.exit(0);
  });
}
