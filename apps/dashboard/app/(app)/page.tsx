import Link from 'next/link';
import { OnboardingChecklist } from '@/components/onboarding-checklist';
import { PerDayChart } from '@/components/per-day-chart';
import { LinkButton, Section } from '@/components/ui';
import { requireContext } from '@/lib/context';
import { num, pct } from '@/lib/format';
import { listKeys } from '@/lib/mutations';
import { getOnboarding, getOverview } from '@/lib/queries';
import { getDb } from '@/lib/server';

export const metadata = { title: 'Overview' };

const PERIODS = [7, 30, 90];

export default async function Overview({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const ctx = await requireContext();
  const requested = Number((await searchParams).days);
  const days = PERIODS.includes(requested) ? requested : 30;
  const o = await getOverview(getDb(), ctx.tenant, days);
  const s = ctx.tenant.settings;
  const shadow = s.shadow_mode || !ctx.tenant.enforcement;
  const cost = o.restrict * s.per_trial_cost;
  const onboarding = o.hasAnySignup ? null : await getOnboarding(getDb(), ctx.tenant.id);
  const publishable = onboarding ? (await listKeys(getDb(), ctx.tenant.id)).find((k) => k.kind === 'publishable')?.display ?? null : null;

  return (
    <div className="grid gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1>Overview</h1>
        <nav aria-label="Period" className="flex rounded-md border border-rule-strong p-0.5 text-sm">
          {PERIODS.map((d) => (
            <Link
              key={d}
              href={`/?days=${d}`}
              aria-current={d === days ? 'true' : undefined}
              className="rounded px-2.5 py-1 font-semibold text-ink-soft aria-[current=true]:bg-ink aria-[current=true]:text-surface"
            >
              {d} days
            </Link>
          ))}
        </nav>
      </div>

      {shadow && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-verify/40 bg-verify-wash px-5 py-4">
          <div className="max-w-prose">
            <p className="font-semibold">Shadow mode is on</p>
            <p className="text-sm text-ink-soft">
              {ctx.tenant.enforcement
                ? 'Every signup is scored and explained, and every action is “allow”. Nothing is blocked until you turn on enforcement.'
                : 'Your plan records scores without enforcing them. Upgrade to act on verify and restrict.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <LinkButton href="/signups?action=restrict">Review what would have been restricted</LinkButton>
            {ctx.tenant.enforcement && (
              <LinkButton href="/settings" variant="primary">
                Turn on enforcement
              </LinkButton>
            )}
          </div>
        </div>
      )}

      {onboarding && (
        <OnboardingChecklist
          mode={ctx.mode}
          sdkInstalled={onboarding.sdkInstalled}
          publishableKey={publishable}
          apiBase={process.env.TG_PUBLIC_API_BASE ?? 'https://api.trialguard.dev'}
        />
      )}

      <dl className="grid grid-cols-2 border-y border-rule md:grid-cols-4">
        <Figure label="Signups" value={num(o.total)} />
        <Figure label={shadow ? 'Would verify' : 'Verify'} value={num(o.verify)} note={pct(o.verify, o.total)} tone="verify" />
        <Figure label={shadow ? 'Would restrict' : 'Restrict'} value={num(o.restrict)} note={pct(o.restrict, o.total)} tone="restrict" />
        <Figure
          label="Trial cost avoided (estimate)"
          value={`$${num(cost)}`}
          note={
            <>
              at ${num(s.per_trial_cost)} per trial,{' '}
              <Link href="/settings" className="underline underline-offset-2">
                change
              </Link>
            </>
          }
        />
      </dl>

      <Section title="Signups per day, by recommended action">
        <PerDayChart data={o.perDay} />
      </Section>

      <div className="grid gap-10 md:grid-cols-2">
        <Section title="Top reasons">
          {o.topReasons.length === 0 ? (
            <p className="text-sm text-ink-soft">No risk evidence in this period.</p>
          ) : (
            <ol className="grid gap-2.5">
              {o.topReasons.map((r) => (
                <li key={r.code} className="flex items-baseline justify-between gap-4">
                  <span>
                    {r.message}
                    <span className="block font-mono text-xs text-ink-faint">{r.code}</span>
                  </span>
                  <span className="font-semibold tabular-nums">{num(r.count)}</span>
                </li>
              ))}
            </ol>
          )}
        </Section>
        <Section title="Accuracy on your own data">
          {o.accuracy.labelled === 0 ? (
            <p className="max-w-prose text-sm text-ink-soft">
              Send feedback (converted to paid, confirmed abuse, marked legit) and this shows how often TrialGuard is right for your
              signups. Marking a signup legit or abuse on its detail page counts too.
            </p>
          ) : (
            <dl className="grid grid-cols-[1fr_auto] gap-y-2.5">
              <dt>Signups with feedback</dt>
              <dd className="font-semibold tabular-nums">{num(o.accuracy.labelled)}</dd>
              <dt>Precision at restrict</dt>
              <dd className="font-semibold tabular-nums">
                {o.accuracy.precisionAtRestrict === null ? 'n/a' : `${Math.round(o.accuracy.precisionAtRestrict * 100)}%`}
              </dd>
              <dt>Abuse caught at verify or above</dt>
              <dd className="font-semibold tabular-nums">
                {o.accuracy.recallAtVerify === null ? 'n/a' : `${Math.round(o.accuracy.recallAtVerify * 100)}%`}
              </dd>
              <dt>Honest users scored as restrict</dt>
              <dd className="font-semibold tabular-nums text-restrict">{num(o.accuracy.falsePositives)}</dd>
            </dl>
          )}
        </Section>
      </div>
    </div>
  );
}

function Figure({ label, value, note, tone }: { label: string; value: string; note?: React.ReactNode; tone?: 'verify' | 'restrict' }) {
  const color = tone === 'verify' ? 'text-verify' : tone === 'restrict' ? 'text-restrict' : '';
  return (
    <div className="border-rule py-4 pr-4 [&:nth-child(even)]:border-l [&:nth-child(even)]:pl-5 md:[&:not(:first-child)]:border-l md:[&:not(:first-child)]:pl-5">
      <dt className="text-sm text-ink-soft">{label}</dt>
      <dd className={`mt-1 text-3xl font-bold tabular-nums tracking-tight ${color}`}>{value}</dd>
      {note && <dd className="text-sm text-ink-soft">{note}</dd>}
    </div>
  );
}
