/**
 * Next.js start-up hook: metrics, traces and error reporting for the dashboard's server side
 * (packages/telemetry). Nothing starts unless OTEL_EXPORTER_OTLP_ENDPOINT or SENTRY_DSN is set.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { startTelemetry } = await import('@trialguard/telemetry');
  await startTelemetry({ service: 'dashboard' });
}

/** Errors thrown while rendering or in route handlers that nothing else caught. */
export async function onRequestError(err: unknown, _request: unknown, context: { routePath?: string; routeType?: string }): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { reportError } = await import('@trialguard/telemetry');
  reportError(err, { route: context.routePath ?? 'unknown', type: context.routeType ?? 'unknown' });
}
