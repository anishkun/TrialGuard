/**
 * Run one job now, without Valkey (cron, first-time setup, debugging):
 *   pnpm --filter @trialguard/worker job refresh-reference [dataset …]
 *   pnpm --filter @trialguard/worker job purge-raw
 *   pnpm --filter @trialguard/worker job report-usage
 *   pnpm --filter @trialguard/worker job rdap example.com
 */
import pino from 'pino';
import { loadConfig } from './config.ts';
import { purgeRaw, rdapLookup, refreshReference, reportUsage } from './jobs/index.ts';
import { createRuntime } from './runtime.ts';

const [name, ...args] = process.argv.slice(2);
const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL, base: { service: 'worker-cli' } });
const runtime = createRuntime(config, log);

try {
  switch (name) {
    case 'refresh-reference':
      await refreshReference(runtime.refresh, args.length ? { datasets: args, mmdb: false } : {});
      break;
    case 'purge-raw':
      console.log(`purged ${await purgeRaw(runtime.db(), { log })} signups`);
      break;
    case 'report-usage':
      console.log(`reported ${await reportUsage(runtime.db(), runtime.meter, { log })} tenant-days`);
      break;
    case 'rdap':
      if (!args[0]) throw new Error('usage: job rdap <domain>');
      console.log(`${args[0]}: registered ${(await rdapLookup(runtime.rdap, args[0])) ?? 'unknown'}`);
      break;
    default:
      console.error('usage: job <refresh-reference [dataset…] | purge-raw | report-usage | rdap <domain>>');
      process.exitCode = 2;
  }
} catch (err) {
  log.error({ err: (err as Error).message }, 'job failed');
  process.exitCode = 1;
} finally {
  await runtime.close();
}
