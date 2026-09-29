import { metrics, SpanStatusCode, trace, type Attributes } from '@opentelemetry/api';
import type { ErrorEvent, Breadcrumb } from '@sentry/node';

/**
 * Metrics, traces and error reporting (docs/15-architecture.md "Observability", NFR-6.3).
 *
 * Code records through the OpenTelemetry API, which does nothing until startTelemetry() registers
 * an SDK, so tests and unconfigured deployments pay nothing. Export is OTLP, configured with the
 * standard variables (OTEL_EXPORTER_OTLP_ENDPOINT, OTEL_EXPORTER_OTLP_HEADERS), so Grafana Cloud or
 * any collector works. Errors go to Sentry or GlitchTip (same SDK) when SENTRY_DSN is set, scrubbed
 * of email addresses, IPs and keys before they leave the process.
 *
 * Only manual spans: auto-instrumenting ESM needs a loader hook, and postgres.js has no
 * instrumentation anyway. The spans that matter are the enrichment steps of an evaluation.
 */

export interface Telemetry {
  shutdown(): Promise<void>;
}

let sentry: typeof import('@sentry/node') | null = null;

export async function startTelemetry(opts: { service: string; env?: NodeJS.ProcessEnv }): Promise<Telemetry> {
  const env = opts.env ?? process.env;
  const stops: (() => Promise<unknown>)[] = [];

  if (env.OTEL_EXPORTER_OTLP_ENDPOINT && env.OTEL_SDK_DISABLED !== 'true') {
    const [{ NodeSDK }, { OTLPTraceExporter }, { OTLPMetricExporter }, { PeriodicExportingMetricReader }] = await Promise.all([
      import('@opentelemetry/sdk-node'),
      import('@opentelemetry/exporter-trace-otlp-http'),
      import('@opentelemetry/exporter-metrics-otlp-http'),
      import('@opentelemetry/sdk-metrics'),
    ]);
    const sdk = new NodeSDK({
      serviceName: env.OTEL_SERVICE_NAME ?? `trialguard-${opts.service}`,
      traceExporter: new OTLPTraceExporter(),
      metricReaders: [
        new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter(), exportIntervalMillis: Number(env.OTEL_METRIC_EXPORT_INTERVAL ?? 60_000) }),
      ],
      instrumentations: [],
    });
    sdk.start();
    stops.push(() => sdk.shutdown());
  }

  if (env.SENTRY_DSN) {
    sentry = await import('@sentry/node');
    sentry.init({
      dsn: env.SENTRY_DSN,
      environment: env.TG_ENVIRONMENT ?? env.NODE_ENV,
      release: env.TG_RELEASE,
      serverName: opts.service,
      // Errors only. Traces go through OpenTelemetry above; never register a competing provider.
      tracesSampleRate: 0,
      enableOpenTelemetrySetup: false,
      // v11 collects most of this by default; opt out of all of it. beforeSend scrubs what is left.
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        databaseQueryData: false,
        queues: false,
        stackFrameVariables: false,
        genAI: { inputs: false, outputs: false },
        graphQL: { document: false, variables: false },
        // Source lines around each frame: string literals in code are not worth the risk.
        frameContextLines: 0,
      },
      beforeSend: scrubEvent,
      beforeBreadcrumb: scrubBreadcrumb,
    });
    stops.push(() => sentry!.close(2000));
  }

  return { shutdown: async () => void (await Promise.allSettled(stops.map((s) => s()))) };
}

/** Report an unexpected error (5xx, failed job). No-op unless SENTRY_DSN is set. */
export function reportError(err: unknown, tags: Record<string, string> = {}): void {
  sentry?.captureException(err, { tags });
}

// --- Scrubbing ------------------------------------------------------------------------------------

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
// Full form, or compressed with `::`. Times such as 10:15:30 have neither and are left alone.
const IPV6 = /(?<![\w:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?)(?![\w:])/gi;
const KEY = /\btg_(?:sk|pk)_(?:live|test)_[A-Za-z0-9]+/g;
const TOKEN = /\btgct_v1\.[A-Za-z0-9._-]+/g;

export function scrubText(s: string): string {
  return s.replace(KEY, '[key]').replace(TOKEN, '[token]').replace(EMAIL, '[email]').replace(IPV4, '[ip]').replace(IPV6, '[ip]');
}

/**
 * Nothing that identifies a person or a key leaves the process (docs/legal: error tracking is a
 * sub-processor). Request bodies, headers, cookies and query strings are dropped outright; free
 * text is pattern-scrubbed.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  delete event.user;
  if (event.request) {
    event.request = { method: event.request.method, url: event.request.url?.split('?')[0] };
  }
  if (event.message) event.message = scrubText(event.message);
  for (const ex of event.exception?.values ?? []) {
    if (ex.value) ex.value = scrubText(ex.value);
    for (const frame of ex.stacktrace?.frames ?? []) {
      delete frame.vars;
      delete frame.pre_context;
      delete frame.context_line;
      delete frame.post_context;
    }
  }
  if (event.extra) event.extra = JSON.parse(scrubText(JSON.stringify(event.extra))) as Record<string, unknown>;
  event.breadcrumbs = event.breadcrumbs?.map((b) => scrubBreadcrumb(b)).filter((b): b is Breadcrumb => b !== null);
  return event;
}

export function scrubBreadcrumb(b: Breadcrumb): Breadcrumb | null {
  // HTTP breadcrumbs carry full URLs and bodies of calls to upstreams; the logs have what we need.
  if (b.category === 'http' || b.category === 'fetch') return null;
  const out: Breadcrumb = { ...b };
  if (out.message) out.message = scrubText(out.message);
  delete out.data;
  return out;
}

// --- Instruments --------------------------------------------------------------------------------------

/**
 * Created on first use, not at import: the OpenTelemetry metrics API has no proxy, so an instrument
 * created before startTelemetry() would stay a no-op for the life of the process.
 */
function lazy<T>(make: () => T): () => T {
  let v: T | undefined;
  return () => (v ??= make());
}

const meter = () => metrics.getMeter('trialguard');

export const instruments = lazy(() => {
  const m = meter();
  return {
    httpDuration: m.createHistogram('tg.http.server.duration', { unit: 'ms', description: 'API request latency by route and status' }),
    enrichmentDuration: m.createHistogram('tg.enrichment.duration', { unit: 'ms', description: 'Latency of each enrichment step of an evaluation' }),
    enrichmentErrors: m.createCounter('tg.enrichment.errors', { description: 'Enrichment steps that failed (the evaluation degrades, it does not fail)' }),
    cacheLookups: m.createCounter('tg.cache.lookups', { description: 'Enrichment cache lookups by cache and result (hit, miss)' }),
    shed: m.createCounter('tg.http.shed', { description: 'Scoring requests refused under overload (503) or dropped because the client had gone' }),
    evaluations: m.createCounter('tg.evaluations', { description: 'Evaluations by mode and recommended action' }),
    jobs: m.createCounter('tg.worker.jobs', { description: 'Worker jobs by name and outcome' }),
    jobDuration: m.createHistogram('tg.worker.job.duration', { unit: 'ms', description: 'Worker job run time' }),
  };
});

/**
 * Time one enrichment step as a span and a histogram sample; count it as an error if it throws.
 * The error is re-thrown: whether a failure degrades or fails is the caller's decision.
 */
export async function timeStep<T>(step: string, fn: () => Promise<T>): Promise<T> {
  const start = performance.now();
  return trace.getTracer('trialguard').startActiveSpan(`enrichment.${step}`, async (span) => {
    try {
      return await fn();
    } catch (err) {
      instruments().enrichmentErrors.add(1, { step });
      span.setStatus({ code: SpanStatusCode.ERROR, message: (err as Error)?.message });
      throw err;
    } finally {
      instruments().enrichmentDuration.record(performance.now() - start, { step });
      span.end();
    }
  });
}

/** Run `fn` inside a span (a whole evaluation, a worker job). */
export async function inSpan<T>(name: string, attributes: Attributes, fn: () => Promise<T>): Promise<T> {
  return trace.getTracer('trialguard').startActiveSpan(name, { attributes }, async (span) => {
    try {
      return await fn();
    } catch (err) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: (err as Error)?.message });
      throw err;
    } finally {
      span.end();
    }
  });
}

/**
 * Reference-list freshness (§9.9) as gauges, read at each export: age in seconds per dataset, and
 * 1 for a dataset that is stale or missing. Alert on these, not on /health.
 */
export function observeReferenceData(read: () => { datasets: { name: string; updatedAt: string | null }[]; stale: string[] }): void {
  const m = meter();
  const age = m.createObservableGauge('tg.reference.age', { unit: 's', description: 'Seconds since each reference dataset was refreshed' });
  const stale = m.createObservableGauge('tg.reference.stale', { description: '1 when a reference dataset is stale or missing' });
  m.addBatchObservableCallback(
    (result) => {
      const now = Date.now();
      const current = read();
      for (const d of current.datasets) {
        if (d.updatedAt) result.observe(age, (now - Date.parse(d.updatedAt)) / 1000, { dataset: d.name });
        result.observe(stale, current.stale.includes(d.name) ? 1 : 0, { dataset: d.name });
      }
    },
    [age, stale],
  );
}
