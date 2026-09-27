import { PLAN_FEATURES } from '@trialguard/core';
import { requireContext } from '@/lib/context';
import { exportSignupsCsv, parseFilters } from '@/lib/queries';
import { getDb } from '@/lib/server';

/** `GET /signups/export?…` — the signup log with the list's filters, as CSV (FR-6.7). */
export async function GET(req: Request): Promise<Response> {
  const ctx = await requireContext();
  if (!PLAN_FEATURES[ctx.tenant.plan].csvExport) {
    return new Response('CSV export is available on the Growth plan and above.', { status: 403 });
  }
  const filters = parseFilters(Object.fromEntries(new URL(req.url).searchParams));
  const { csv, truncated } = await exportSignupsCsv(getDb(), ctx.tenant, filters);
  const date = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="trialguard-signups-${ctx.mode}-${date}.csv"`,
      'Cache-Control': 'no-store',
      ...(truncated && { 'X-TrialGuard-Truncated': 'true' }),
    },
  });
}
