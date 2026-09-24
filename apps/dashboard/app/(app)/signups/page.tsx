import Link from 'next/link';
import { ActionBadge, ScoreBar } from '@/components/evidence';
import { Button, Input, Notice, Select } from '@/components/ui';
import { requireContext } from '@/lib/context';
import { num, STATUS_LABEL, timeAgo } from '@/lib/format';
import { EXPORT_LIMIT, listSignups, parseFilters, type Action, type Status } from '@/lib/queries';
import { PLAN_FEATURES } from '@trialguard/core';
import { getDb } from '@/lib/server';

export const metadata = { title: 'Signups' };

type Params = { action?: string; status?: string; min?: string; days?: string; q?: string; page?: string; deleted?: string };

const ACTIONS: Action[] = ['allow', 'verify', 'restrict'];
const STATUSES = Object.keys(STATUS_LABEL) as Status[];

export default async function Signups({ searchParams }: { searchParams: Promise<Params> }) {
  const ctx = await requireContext();
  const p = await searchParams;
  const filters = parseFilters(p);
  const canExport = PLAN_FEATURES[ctx.tenant.plan].csvExport;
  const result = await listSignups(getDb(), ctx.tenant, filters);
  const qs = (patch: Record<string, string | number | undefined>) => {
    const merged = { ...p, deleted: undefined, ...patch };
    const s = new URLSearchParams(
      Object.entries(merged)
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => [k, String(v)]),
    );
    return `/signups?${s.toString()}`;
  };
  const exportHref = qs({ page: undefined }).replace('/signups?', '/signups/export?');

  return (
    <div className="grid gap-6">
      <div className="flex items-baseline justify-between">
        <h1>Signups</h1>
        <div className="flex flex-wrap items-baseline gap-4">
          <p className="text-sm text-ink-soft">{num(result.total)} in the last {filters.days} days</p>
          {canExport ? (
            // A plain link: the route answers with a file, not a page.
            <a href={exportHref} download className="text-sm font-semibold underline" title={`Up to ${num(EXPORT_LIMIT)} rows, with these filters`}>
              Export CSV
            </a>
          ) : (
            <span className="text-sm text-ink-faint" title="Available on the Growth plan and above">
              CSV export: Growth plan
            </span>
          )}
        </div>
      </div>

      {p.deleted && <Notice tone="ok">Signup deleted, with every signal stored for it.</Notice>}

      <form className="flex flex-wrap items-end gap-3" aria-label="Filter signups">
        <label className="grid gap-1 text-sm font-semibold">
          Recommended action
          <Select name="action" defaultValue={filters.action ?? ''}>
            <option value="">All</option>
            {ACTIONS.map((a) => (
              <option key={a} value={a}>
                {a[0]!.toUpperCase() + a.slice(1)}
              </option>
            ))}
          </Select>
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          Status
          <Select name="status" defaultValue={filters.status ?? ''}>
            <option value="">All</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </Select>
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          Score at least
          <Input name="min" type="number" min={0} max={100} defaultValue={filters.minScore || ''} className="w-24" />
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          Period
          <Select name="days" defaultValue={String(filters.days)}>
            {[7, 30, 90, 365].map((d) => (
              <option key={d} value={d}>
                Last {d} days
              </option>
            ))}
          </Select>
        </label>
        <label className="grid min-w-56 flex-1 gap-1 text-sm font-semibold">
          Search
          <Input name="q" type="search" defaultValue={filters.q ?? ''} placeholder="Email, signup id or your user id" />
        </label>
        <Button type="submit">Apply</Button>
      </form>

      {result.rows.length === 0 ? (
        <p className="border-t border-rule py-10 text-center text-ink-soft">
          {result.total === 0 && !p.q && !p.action && !p.status && !p.min
            ? 'No signups in this period yet. Scored signups appear here within seconds of your evaluate call.'
            : 'No signups match these filters.'}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-rule-strong text-left text-ink-soft">
                <th scope="col" className="py-2 pr-4 font-semibold">Score</th>
                <th scope="col" className="py-2 pr-4 font-semibold">Recommended</th>
                <th scope="col" className="py-2 pr-4 font-semibold">Email</th>
                <th scope="col" className="py-2 pr-4 font-semibold">Top reason</th>
                <th scope="col" className="py-2 font-semibold whitespace-nowrap">When</th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map((r) => (
                <tr key={r.id} className="group border-b border-rule align-top hover:bg-surface">
                  <td className="py-3 pr-4">
                    <Link href={`/signups/${r.id}`} className="block focus-visible:outline-offset-4" aria-label={`Signup ${r.id}, score ${r.score}`}>
                      <ScoreBar score={r.score} action={r.recommendedAction} />
                    </Link>
                  </td>
                  <td className="py-3 pr-4">
                    <ActionBadge action={r.recommendedAction} shadow={r.shadowMode && r.recommendedAction !== 'allow'} />
                  </td>
                  <td className="py-3 pr-4">
                    <Link href={`/signups/${r.id}`} className="font-semibold group-hover:underline">
                      {r.email ?? <span className="font-normal text-ink-faint">deleted after retention</span>}
                    </Link>
                    {(r.status === 'confirmed_legit' || r.status === 'confirmed_abuse' || r.status === 'converted_to_paid') && (
                      <span className={`block text-xs ${r.status === 'confirmed_abuse' ? 'text-restrict' : 'text-allow'}`}>{STATUS_LABEL[r.status]}</span>
                    )}
                  </td>
                  <td className="max-w-md py-3 pr-4 text-ink-soft">
                    {r.topReason ? (
                      <>
                        {r.topReason.message}{' '}
                        <span className="whitespace-nowrap font-semibold text-ink">
                          ({r.topReason.points > 0 ? '+' : ''}
                          {r.topReason.points})
                        </span>
                      </>
                    ) : (
                      'No risk evidence'
                    )}
                  </td>
                  <td className="py-3 whitespace-nowrap text-ink-soft" title={r.createdAt.toISOString()}>
                    {timeAgo(r.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {result.pages > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-end gap-3 text-sm">
          {result.page > 1 && (
            <Link className="font-semibold underline-offset-2 hover:underline" href={qs({ page: result.page - 1 })}>
              Previous
            </Link>
          )}
          <span className="text-ink-soft">
            Page {result.page} of {result.pages}
          </span>
          {result.page < result.pages && (
            <Link className="font-semibold underline-offset-2 hover:underline" href={qs({ page: result.page + 1 })}>
              Next
            </Link>
          )}
        </nav>
      )}
      <p className="text-xs text-ink-faint">Viewing {ctx.mode} data.</p>
    </div>
  );
}
